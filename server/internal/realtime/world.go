package realtime

import (
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/gorilla/websocket"
)

const worldShardCount = 32

// WorldPeerSnapshot is the authoritative per-peer state sent in welcome, join_res, and peer_join.
type WorldPeerSnapshot struct {
	ID           string          `json:"id"`
	Name         string          `json:"name"`
	ColorIdx     int             `json:"colorIdx"`
	AvatarIdx    int             `json:"avatarIdx"`
	KOs          int             `json:"kos"`
	CustomAvatar *string         `json:"customAvatar"`
	CustomSkin   json.RawMessage `json:"customSkin"`
	OW           map[string]any  `json:"ow"`
	StateB64     string          `json:"stateB64,omitempty"`
}

// WorldLobbyRoom is an entry in the global lobby room list.
type WorldLobbyRoom struct {
	Slug   string `json:"slug"`
	Title  string `json:"title"`
	Count  int    `json:"count"`
	Locked bool   `json:"locked"`
	HostID string `json:"hostId"`
}

// WorldStats exposes live metrics for /api/realtime/stats.
type WorldStats struct {
	Rooms      int            `json:"rooms"`
	Online     int            `json:"online"`
	RoomCounts map[string]int `json:"roomCounts"`
}

type worldPeer struct {
	client       *worldClient
	id           string
	name         string
	colorIdx     int
	avatarIdx    int
	kos          int
	customAvatar *string
	customSkin   json.RawMessage
	ow           map[string]any
	owDirty      bool
	state        [RiderStateBytes]byte
	hasState     bool
	stateDirty   bool
	joinedSeq    uint64
}

func (p *worldPeer) snapshot() WorldPeerSnapshot {
	var av *string
	if p.customAvatar != nil {
		cp := *p.customAvatar
		av = &cp
	}
	var skin json.RawMessage
	if len(p.customSkin) > 0 {
		skin = append(json.RawMessage(nil), p.customSkin...)
	} else {
		skin = json.RawMessage("null")
	}
	var owCopy map[string]any
	if p.ow != nil {
		owCopy = cloneMap(p.ow)
	}
	stateB64 := ""
	if p.hasState {
		stateB64 = base64.StdEncoding.EncodeToString(p.state[:])
	}
	return WorldPeerSnapshot{
		ID:           p.id,
		Name:         p.name,
		ColorIdx:     p.colorIdx,
		AvatarIdx:    p.avatarIdx,
		KOs:          p.kos,
		CustomAvatar: av,
		CustomSkin:   skin,
		OW:           owCopy,
		StateB64:     stateB64,
	}
}

type worldClient struct {
	engine    *WorldEngine
	tr        *connTransport
	id        string
	name      string
	colorIdx  int
	avatarIdx int

	// Cached identity fields preserved across room switches (owned by readPump goroutine).
	kos          int
	customAvatar *string
	customSkin   json.RawMessage
	ow           map[string]any
	state        [RiderStateBytes]byte
	hasState     bool

	roomMu      sync.Mutex
	currentRoom *worldRoom
	evicted     bool
}

type riderStateUpdate struct {
	client *worldClient
	state  [RiderStateBytes]byte
}

type worldRoomJoinResult struct {
	ok      bool
	errCode string
	room    string
	title   string
	locked  bool
	isHost  bool
	created bool
	peers   []WorldPeerSnapshot
	weather map[string]any
}

type worldRoom struct {
	engine *WorldEngine
	shard  *worldRoomShard
	slug   string

	// Protected by shard.mu for zero-race lifecycle teardown.
	inflight int

	cmdCh   chan func(*worldRoom)
	stateCh chan riderStateUpdate
	done    chan struct{}

	// Owned exclusively by the room actor goroutine.
	title        string
	locked       bool
	pwdHash      string
	hostID       string
	nextJoinSeq  uint64
	members      map[string]*worldPeer
	weather      map[string]any
	weatherExpMs int64 // 0 = no expiration
}

type worldRoomShard struct {
	mu    sync.RWMutex
	rooms map[string]*worldRoom
}

// WorldEngine is the sharded Room-Actor real-time engine for /ws/world.
type WorldEngine struct {
	shards [worldShardCount]worldRoomShard

	sessionsMu sync.RWMutex
	sessions   map[string]*worldClient

	lobbyMu          sync.RWMutex
	lobbyRooms       map[string]WorldLobbyRoom
	lobbyNotifyTimer *time.Timer
	lobbyPending     bool

	closed atomic.Bool
	stopCh chan struct{}
}

func NewWorldEngine() *WorldEngine {
	e := &WorldEngine{
		sessions: make(map[string]*worldClient),
		lobbyRooms: map[string]WorldLobbyRoom{
			"global": {
				Slug:   "global",
				Title:  "global",
				Count:  0,
				Locked: false,
				HostID: "",
			},
		},
		stopCh: make(chan struct{}),
	}
	for i := range e.shards {
		e.shards[i].rooms = make(map[string]*worldRoom)
	}
	return e
}

// Close shuts down all room actors and disconnects all world clients cleanly.
func (e *WorldEngine) Close() {
	if !e.closed.CompareAndSwap(false, true) {
		return
	}
	close(e.stopCh)

	e.lobbyMu.Lock()
	if e.lobbyNotifyTimer != nil {
		e.lobbyNotifyTimer.Stop()
		e.lobbyNotifyTimer = nil
	}
	e.lobbyMu.Unlock()

	e.sessionsMu.RLock()
	clients := make([]*worldClient, 0, len(e.sessions))
	for _, c := range e.sessions {
		clients = append(clients, c)
	}
	e.sessionsMu.RUnlock()

	for _, c := range clients {
		c.tr.Close()
	}
}

func (e *WorldEngine) shardFor(slug string) *worldRoomShard {
	return &e.shards[shardIndex(slug, worldShardCount)]
}

// execOnRoom guarantees the room actor exists and executes fn inside it,
// keeping inflight > 0 so the actor cannot tear down before fn completes.
func (e *WorldEngine) execOnRoom(slug string, fn func(*worldRoom)) bool {
	if e.closed.Load() {
		return false
	}
	sh := e.shardFor(slug)
	sh.mu.Lock()
	r := sh.rooms[slug]
	if r == nil {
		r = &worldRoom{
			engine:  e,
			shard:   sh,
			slug:    slug,
			title:   slug,
			cmdCh:   make(chan func(*worldRoom), 256),
			stateCh: make(chan riderStateUpdate, 512),
			done:    make(chan struct{}),
			members: make(map[string]*worldPeer),
		}
		sh.rooms[slug] = r
		go r.run()
	}
	r.inflight++
	sh.mu.Unlock()

	select {
	case r.cmdCh <- fn:
		return true
	case <-e.stopCh:
		sh.mu.Lock()
		r.inflight--
		sh.mu.Unlock()
		return false
	}
}

// execOnExistingRoom runs fn on an already-known *worldRoom if it is still active.
func (e *WorldEngine) execOnExistingRoom(r *worldRoom, fn func(*worldRoom)) bool {
	if r == nil || e.closed.Load() {
		return false
	}
	sh := r.shard
	sh.mu.Lock()
	if sh.rooms[r.slug] != r {
		sh.mu.Unlock()
		return false
	}
	r.inflight++
	sh.mu.Unlock()

	select {
	case r.cmdCh <- fn:
		return true
	case <-r.done:
		sh.mu.Lock()
		r.inflight--
		sh.mu.Unlock()
		return false
	case <-e.stopCh:
		sh.mu.Lock()
		r.inflight--
		sh.mu.Unlock()
		return false
	}
}

func (r *worldRoom) run() {
	ticker := time.NewTicker(RoomTickInterval)
	defer func() {
		ticker.Stop()
		close(r.done)
	}()

	for {
		select {
		case <-r.engine.stopCh:
			return
		case fn := <-r.cmdCh:
			fn(r)
			if r.decInflightAndMaybeExit() {
				return
			}
		case upd := <-r.stateCh:
			r.applyStateUpdate(upd)
		case <-ticker.C:
			// Drain any queued high-frequency state updates before flushing the 20Hz batch.
		drainLoop:
			for {
				select {
				case upd := <-r.stateCh:
					r.applyStateUpdate(upd)
				default:
					break drainLoop
				}
			}
			r.flushTick()
		}
	}
}

func (r *worldRoom) decInflightAndMaybeExit() bool {
	sh := r.shard
	sh.mu.Lock()
	r.inflight--
	shouldExit := len(r.members) == 0 && r.inflight == 0
	if shouldExit && sh.rooms[r.slug] == r {
		delete(sh.rooms, r.slug)
	}
	sh.mu.Unlock()
	return shouldExit
}

func (r *worldRoom) applyStateUpdate(upd riderStateUpdate) {
	p, ok := r.members[upd.client.id]
	if !ok || p.client != upd.client {
		return
	}
	changed := !p.hasState || !riderStateMeaningfullyEqual(p.state, upd.state)
	p.state = upd.state
	p.hasState = true
	if changed {
		p.stateDirty = true
	}
}

func (r *worldRoom) flushTick() {
	if len(r.members) < 2 {
		// Still clear dirty flags if solo in room so no stale dirty burst later.
		for _, p := range r.members {
			p.stateDirty = false
			p.owDirty = false
		}
		return
	}

	// 1. Build 0x02 Little-Endian binary state batches for dirty riders.
	dirtyPeers := make([]*worldPeer, 0, len(r.members))
	totalEntryBytes := 0
	for _, p := range r.members {
		if p.hasState && p.stateDirty {
			dirtyPeers = append(dirtyPeers, p)
			totalEntryBytes += 1 + len(p.id) + RiderStateBytes
		}
	}
	if len(dirtyPeers) > 0 {
		for _, rc := range r.members {
			count := len(dirtyPeers)
			payloadBytes := totalEntryBytes
			if rc.hasState && rc.stateDirty {
				count--
				payloadBytes -= 1 + len(rc.id) + RiderStateBytes
			}
			if count <= 0 {
				continue
			}
			buf := make([]byte, 3+payloadBytes)
			buf[0] = OpServerStateBatch
			binary.LittleEndian.PutUint16(buf[1:3], uint16(count))
			off := 3
			for _, dp := range dirtyPeers {
				if dp == rc {
					continue
				}
				idLen := len(dp.id)
				if idLen > 255 {
					idLen = 255
				}
				buf[off] = byte(idLen)
				off++
				copy(buf[off:off+idLen], dp.id[:idLen])
				off += idLen
				copy(buf[off:off+RiderStateBytes], dp.state[:])
				off += RiderStateBytes
			}
			rc.client.tr.SendCoalescedBinary(buf)
		}
		for _, dp := range dirtyPeers {
			dp.stateDirty = false
		}
	}

	// 2. Flush any dirty open-world / on-foot poses at 40Hz via coalesced batch frames
	// so slow links never queue stale poses (eliminates rubber-banding & catch-up drift).
	dirtyOWPeers := make([]*worldPeer, 0, len(r.members))
	for _, p := range r.members {
		if p.owDirty && p.ow != nil {
			dirtyOWPeers = append(dirtyOWPeers, p)
		}
	}
	if len(dirtyOWPeers) > 0 {
		sort.Slice(dirtyOWPeers, func(i, j int) bool { return dirtyOWPeers[i].id < dirtyOWPeers[j].id })
		for _, rc := range r.members {
			entries := make([]map[string]any, 0, len(dirtyOWPeers))
			for _, dp := range dirtyOWPeers {
				if dp == rc {
					continue
				}
				entry := make(map[string]any, len(dp.ow)+1)
				for k, v := range dp.ow {
					entry[k] = v
				}
				entry["id"] = dp.id
				entries = append(entries, entry)
			}
			if len(entries) == 0 {
				continue
			}
			raw, err := json.Marshal(map[string]any{
				"t":     "peer_ow_batch",
				"peers": entries,
			})
			if err != nil {
				continue
			}
			rc.client.tr.SendCoalescedStateJSON(raw)
		}
		for _, dp := range dirtyOWPeers {
			dp.owDirty = false
		}
	}
}

func marshalPeerOW(id string, pose map[string]any) []byte {
	out := make(map[string]any, len(pose)+2)
	for k, v := range pose {
		out[k] = v
	}
	out["t"] = "peer_ow"
	out["id"] = id
	raw, err := json.Marshal(out)
	if err != nil {
		return nil
	}
	return raw
}

func (r *worldRoom) currentWeather() map[string]any {
	if r.weather == nil {
		return nil
	}
	if r.weatherExpMs > 0 && nowMs() >= r.weatherExpMs {
		r.weather = nil
		r.weatherExpMs = 0
		return nil
	}
	return cloneMap(r.weather)
}

func (r *worldRoom) syncLobby() {
	r.engine.updateLobbyRoom(WorldLobbyRoom{
		Slug:   r.slug,
		Title:  r.title,
		Count:  len(r.members),
		Locked: r.locked,
		HostID: r.hostID,
	})
}

func (r *worldRoom) broadcastReliable(raw []byte, excludeID string) {
	for id, m := range r.members {
		if id == excludeID {
			continue
		}
		m.client.tr.SendReliableRaw(raw)
	}
}

func (r *worldRoom) broadcastRoomInfo() {
	for _, m := range r.members {
		m.client.tr.SendReliableJSON(map[string]any{
			"t":      "room_info",
			"room":   r.slug,
			"title":  r.title,
			"locked": r.locked,
			"isHost": m.id == r.hostID,
		})
	}
}

func (r *worldRoom) electNewHost() string {
	var best *worldPeer
	for _, m := range r.members {
		if best == nil || m.joinedSeq < best.joinedSeq || (m.joinedSeq == best.joinedSeq && m.id < best.id) {
			best = m
		}
	}
	if best == nil {
		return ""
	}
	return best.id
}

func (r *worldRoom) handleJoin(c *worldClient, pwd, title string) worldRoomJoinResult {
	created := len(r.members) == 0

	// Password enforcement (global is always unlocked).
	if r.slug != "global" {
		if created {
			r.title = sanitizeRoomTitle(title, r.slug)
			if pwd != "" {
				r.locked = true
				r.pwdHash = hashRoomPassword(r.slug, pwd)
			} else {
				r.locked = false
				r.pwdHash = ""
			}
		} else if r.locked {
			if pwd == "" {
				return worldRoomJoinResult{
					ok:      false,
					errCode: "password_required",
					room:    r.slug,
					title:   r.title,
					locked:  true,
				}
			}
			if hashRoomPassword(r.slug, pwd) != r.pwdHash {
				return worldRoomJoinResult{
					ok:      false,
					errCode: "wrong_password",
					room:    r.slug,
					title:   r.title,
					locked:  true,
				}
			}
		}
	} else {
		r.title = "global"
		r.locked = false
		r.pwdHash = ""
	}

	// If same cid somehow still exists in this room (e.g. concurrent reconnect race), replace cleanly.
	if existing, exists := r.members[c.id]; exists && existing.client != c {
		existing.client.tr.Close()
		delete(r.members, c.id)
		leaveRaw, _ := json.Marshal(map[string]any{
			"t":  "peer_leave",
			"id": c.id,
		})
		r.broadcastReliable(leaveRaw, c.id)
	}

	r.nextJoinSeq++
	var avCopy *string
	if c.customAvatar != nil {
		s := *c.customAvatar
		avCopy = &s
	}
	var skinCopy json.RawMessage
	if len(c.customSkin) > 0 {
		skinCopy = append(json.RawMessage(nil), c.customSkin...)
	}
	var owCopy map[string]any
	if c.ow != nil {
		owCopy = cloneMap(c.ow)
	}

	peer := &worldPeer{
		client:       c,
		id:           c.id,
		name:         c.name,
		colorIdx:     c.colorIdx,
		avatarIdx:    c.avatarIdx,
		kos:          c.kos,
		customAvatar: avCopy,
		customSkin:   skinCopy,
		ow:           owCopy,
		state:        c.state,
		hasState:     c.hasState,
		joinedSeq:    r.nextJoinSeq,
	}

	// Build authoritative peer snapshot BEFORE inserting self (or skipping self).
	peers := make([]WorldPeerSnapshot, 0, len(r.members))
	for id, m := range r.members {
		if id == c.id {
			continue
		}
		peers = append(peers, m.snapshot())
	}
	sort.Slice(peers, func(i, j int) bool { return peers[i].ID < peers[j].ID })

	r.members[c.id] = peer
	if r.hostID == "" || r.members[r.hostID] == nil {
		r.hostID = c.id
	}

	// Notify existing peers immediately of the new joiner.
	joinRaw, _ := json.Marshal(map[string]any{
		"t":    "peer_join",
		"peer": peer.snapshot(),
	})
	r.broadcastReliable(joinRaw, c.id)

	r.syncLobby()

	return worldRoomJoinResult{
		ok:      true,
		room:    r.slug,
		title:   r.title,
		locked:  r.locked,
		isHost:  r.hostID == c.id,
		created: created,
		peers:   peers,
		weather: r.currentWeather(),
	}
}

func (r *worldRoom) handleLeave(c *worldClient) {
	existing, ok := r.members[c.id]
	if !ok || existing.client != c {
		return
	}
	delete(r.members, c.id)

	leaveRaw, _ := json.Marshal(map[string]any{
		"t":  "peer_leave",
		"id": c.id,
	})
	r.broadcastReliable(leaveRaw, c.id)

	if len(r.members) == 0 {
		r.hostID = ""
		r.weather = nil
		r.weatherExpMs = 0
		r.syncLobby()
		return
	}

	if r.hostID == c.id {
		r.hostID = r.electNewHost()
		r.broadcastRoomInfo()
	}
	r.syncLobby()
}

func (e *WorldEngine) tryJoinRoom(slug string, c *worldClient, pwd, title string) (*worldRoom, worldRoomJoinResult) {
	resCh := make(chan struct {
		room *worldRoom
		res  worldRoomJoinResult
	}, 1)

	ok := e.execOnRoom(slug, func(r *worldRoom) {
		res := r.handleJoin(c, pwd, title)
		resCh <- struct {
			room *worldRoom
			res  worldRoomJoinResult
		}{room: r, res: res}
	})
	if !ok {
		return nil, worldRoomJoinResult{ok: false, errCode: "invalid_room", room: slug}
	}
	out := <-resCh
	return out.room, out.res
}

func (e *WorldEngine) leaveRoomSync(r *worldRoom, c *worldClient) {
	if r == nil {
		return
	}
	done := make(chan struct{}, 1)
	ok := e.execOnExistingRoom(r, func(rm *worldRoom) {
		rm.handleLeave(c)
		done <- struct{}{}
	})
	if ok {
		<-done
	}
}

func (e *WorldEngine) updateLobbyRoom(info WorldLobbyRoom) {
	e.lobbyMu.Lock()
	if info.Count <= 0 {
		if info.Slug == "global" {
			e.lobbyRooms["global"] = WorldLobbyRoom{
				Slug:   "global",
				Title:  "global",
				Count:  0,
				Locked: false,
				HostID: "",
			}
		} else {
			delete(e.lobbyRooms, info.Slug)
		}
	} else {
		e.lobbyRooms[info.Slug] = info
	}

	if !e.closed.Load() && !e.lobbyPending {
		e.lobbyPending = true
		e.lobbyNotifyTimer = time.AfterFunc(LobbyThrottleWindow, e.flushLobbyBroadcast)
	}
	e.lobbyMu.Unlock()
}

func (e *WorldEngine) flushLobbyBroadcast() {
	e.lobbyMu.Lock()
	e.lobbyPending = false
	e.lobbyNotifyTimer = nil
	e.lobbyMu.Unlock()

	if e.closed.Load() {
		return
	}
	raw, err := json.Marshal(map[string]any{
		"t":     "lobby",
		"rooms": e.LobbySnapshot(),
	})
	if err != nil {
		return
	}

	e.sessionsMu.RLock()
	clients := make([]*worldClient, 0, len(e.sessions))
	for _, c := range e.sessions {
		clients = append(clients, c)
	}
	e.sessionsMu.RUnlock()

	for _, c := range clients {
		c.tr.SendReliableRaw(raw)
	}
}

// LobbySnapshot returns a sorted snapshot of all active rooms (always including global).
func (e *WorldEngine) LobbySnapshot() []WorldLobbyRoom {
	e.lobbyMu.RLock()
	out := make([]WorldLobbyRoom, 0, len(e.lobbyRooms))
	for _, rm := range e.lobbyRooms {
		out = append(out, rm)
	}
	e.lobbyMu.RUnlock()

	sort.Slice(out, func(i, j int) bool {
		if out[i].Slug == "global" {
			return true
		}
		if out[j].Slug == "global" {
			return false
		}
		if out[i].Count != out[j].Count {
			return out[i].Count > out[j].Count
		}
		return out[i].Slug < out[j].Slug
	})
	return out
}

// Stats returns live metrics for /api/realtime/stats.
func (e *WorldEngine) Stats() WorldStats {
	e.lobbyMu.RLock()
	roomCounts := make(map[string]int, len(e.lobbyRooms))
	activeRooms := 0
	for slug, rm := range e.lobbyRooms {
		if rm.Count > 0 {
			activeRooms++
			roomCounts[slug] = rm.Count
		}
	}
	e.lobbyMu.RUnlock()

	e.sessionsMu.RLock()
	online := len(e.sessions)
	e.sessionsMu.RUnlock()

	return WorldStats{
		Rooms:      activeRooms,
		Online:     online,
		RoomCounts: roomCounts,
	}
}

// ServeWS handles GET /ws/world?cid=&name=&room=&pwd=&title=&color=&avatar=
func (e *WorldEngine) ServeWS(w http.ResponseWriter, r *http.Request) {
	if e.closed.Load() {
		http.Error(w, "service unavailable", http.StatusServiceUnavailable)
		return
	}

	q := r.URL.Query()
	cid := sanitizeClientID(q.Get("cid"), "vm")
	name := sanitizeDisplayName(q.Get("name"), fallbackRiderName(cid), 24)
	requestedRoom := SanitizeRoomSlug(q.Get("room"))
	if requestedRoom == "" {
		requestedRoom = "global"
	}
	pwd := strings.TrimSpace(q.Get("pwd"))
	if pwd == "" {
		pwd = strings.TrimSpace(q.Get("password"))
	}
	title := strings.TrimSpace(q.Get("title"))
	colorIdx, _ := strconv.Atoi(q.Get("color"))
	avatarIdx, _ := strconv.Atoi(q.Get("avatar"))

	conn, err := wsUpgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}

	c := &worldClient{
		engine:    e,
		tr:        newConnTransport(conn),
		id:        cid,
		name:      name,
		colorIdx:  colorIdx,
		avatarIdx: avatarIdx,
	}

	// Atomically register session and smoothly evict any previous connection with the same cid.
	e.sessionsMu.Lock()
	old := e.sessions[cid]
	e.sessions[cid] = c
	e.sessionsMu.Unlock()

	if old != nil && old != c {
		old.evict()
	}

	go c.tr.writePump()

	// Attempt to join requested room; on password error, emit room_error and fall back to global.
	rm, joinRes := e.tryJoinRoom(requestedRoom, c, pwd, title)
	var fallbackRoomErr string
	if !joinRes.ok {
		fallbackRoomErr = joinRes.errCode
		c.tr.SendReliableJSON(map[string]any{
			"t":     "room_error",
			"error": joinRes.errCode,
			"room":  requestedRoom,
		})
		rm, joinRes = e.tryJoinRoom("global", c, "", "global")
	}

	if !joinRes.ok || rm == nil {
		e.cleanupClient(c)
		return
	}

	c.roomMu.Lock()
	if c.evicted {
		c.roomMu.Unlock()
		e.leaveRoomSync(rm, c)
		e.cleanupClient(c)
		return
	}
	c.currentRoom = rm
	c.roomMu.Unlock()

	welcomePayload := map[string]any{
		"t":       "welcome",
		"id":      c.id,
		"room":    joinRes.room,
		"title":   joinRes.title,
		"locked":  joinRes.locked,
		"isHost":  joinRes.isHost,
		"st":      nowMs(),
		"peers":   joinRes.peers,
		"lobby":   e.LobbySnapshot(),
		"weather": joinRes.weather,
	}
	if fallbackRoomErr != "" {
		welcomePayload["fallbackFrom"] = requestedRoom
		welcomePayload["roomError"] = fallbackRoomErr
	}
	c.tr.SendReliableJSON(welcomePayload)

	c.readPump()
}

func (c *worldClient) evict() {
	c.roomMu.Lock()
	c.evicted = true
	rm := c.currentRoom
	c.currentRoom = nil
	c.roomMu.Unlock()

	c.tr.Close()
	if rm != nil {
		c.engine.leaveRoomSync(rm, c)
	}
}

func (e *WorldEngine) cleanupClient(c *worldClient) {
	c.roomMu.Lock()
	rm := c.currentRoom
	c.currentRoom = nil
	c.roomMu.Unlock()

	if rm != nil {
		e.leaveRoomSync(rm, c)
	}

	e.sessionsMu.Lock()
	if e.sessions[c.id] == c {
		delete(e.sessions, c.id)
	}
	e.sessionsMu.Unlock()

	c.tr.Close()
}

func (c *worldClient) getRoom() *worldRoom {
	c.roomMu.Lock()
	rm := c.currentRoom
	c.roomMu.Unlock()
	return rm
}

func (c *worldClient) readPump() {
	defer c.engine.cleanupClient(c)

	c.tr.conn.SetReadLimit(MaxWSReadLimit)
	_ = c.tr.conn.SetReadDeadline(time.Now().Add(ReadPongWait))
	c.tr.conn.SetPongHandler(func(string) error {
		_ = c.tr.conn.SetReadDeadline(time.Now().Add(ReadPongWait))
		return nil
	})

	for {
		msgType, raw, err := c.tr.conn.ReadMessage()
		if err != nil {
			return
		}
		_ = c.tr.conn.SetReadDeadline(time.Now().Add(ReadPongWait))

		if msgType == websocket.BinaryMessage {
			c.handleBinaryFrame(raw)
			continue
		}
		if msgType == websocket.TextMessage {
			c.handleTextFrame(raw)
		}
	}
}

func (c *worldClient) handleBinaryFrame(raw []byte) {
	if len(raw) != 1+RiderStateBytes || raw[0] != OpClientRiderState {
		return
	}
	var state [RiderStateBytes]byte
	copy(state[:], raw[1:1+RiderStateBytes])
	c.state = state
	c.hasState = true

	rm := c.getRoom()
	if rm == nil {
		return
	}
	select {
	case rm.stateCh <- riderStateUpdate{client: c, state: state}:
	case <-rm.done:
	default:
	}
}

func (c *worldClient) handleTextFrame(raw []byte) {
	var env struct {
		T         string          `json:"t"`
		TS        any             `json:"ts"`
		ReqID     any             `json:"reqId"`
		Room      string          `json:"room"`
		Pwd       string          `json:"pwd"`
		Title     string          `json:"title"`
		Name      string          `json:"name"`
		ColorIdx  *int            `json:"colorIdx"`
		AvatarIdx *int            `json:"avatarIdx"`
		KOs       *int            `json:"kos"`
		DataURL   *string         `json:"dataUrl"`
		Skin      json.RawMessage `json:"skin"`
		Kind      string          `json:"kind"`
		Payload   json.RawMessage `json:"payload"`
	}
	if err := json.Unmarshal(raw, &env); err != nil {
		return
	}

	switch env.T {
	case "ping":
		c.tr.SendReliableJSON(map[string]any{
			"t":  "pong",
			"ts": env.TS,
			"st": nowMs(),
		})

	case "lobby_req":
		c.tr.SendReliableJSON(map[string]any{
			"t":     "lobby",
			"rooms": c.engine.LobbySnapshot(),
		})

	case "join_room":
		c.handleJoinRoom(env.ReqID, env.Room, env.Pwd, env.Title)

	case "set_title":
		c.handleSetTitle(env.Title)

	case "profile":
		c.handleProfile(env.Name, env.ColorIdx, env.AvatarIdx, env.KOs)

	case "custom_avatar":
		c.handleCustomAvatar(env.DataURL)

	case "custom_skin":
		c.handleCustomSkin(env.Skin)

	case "ow":
		c.handleOpenWorldPose(raw)

	case "hit", "item", "skill", "relic", "vox", "weather":
		c.handleWorldEvent(env.T, env.Payload, raw)

	case "ev":
		if isValidWorldEventKind(env.Kind) {
			c.handleWorldEvent(env.Kind, env.Payload, raw)
		}
	}
}

func (c *worldClient) handleJoinRoom(reqID any, rawRoom, rawPwd, rawTitle string) {
	oldRoom := c.getRoom()
	slug := SanitizeRoomSlug(rawRoom)
	if slug == "" {
		curSlug := "global"
		curTitle := "global"
		curLocked := false
		curHost := false
		if oldRoom != nil {
			curSlug = oldRoom.slug
		}
		c.tr.SendReliableJSON(map[string]any{
			"t":      "join_res",
			"reqId":  reqID,
			"ok":     false,
			"error":  "invalid_room",
			"room":   curSlug,
			"title":  curTitle,
			"locked": curLocked,
			"isHost": curHost,
		})
		return
	}

	pwd := strings.TrimSpace(rawPwd)
	title := strings.TrimSpace(rawTitle)

	// Re-joining the exact same room: return fresh authoritative room snapshot.
	if oldRoom != nil && oldRoom.slug == slug {
		resCh := make(chan worldRoomJoinResult, 1)
		ok := c.engine.execOnExistingRoom(oldRoom, func(r *worldRoom) {
			if title != "" && r.hostID == c.id && r.slug != "global" {
				r.title = sanitizeRoomTitle(title, r.slug)
				r.syncLobby()
				r.broadcastRoomInfo()
			}
			peers := make([]WorldPeerSnapshot, 0, len(r.members))
			for id, m := range r.members {
				if id == c.id {
					continue
				}
				peers = append(peers, m.snapshot())
			}
			sort.Slice(peers, func(i, j int) bool { return peers[i].ID < peers[j].ID })
			resCh <- worldRoomJoinResult{
				ok:      true,
				room:    r.slug,
				title:   r.title,
				locked:  r.locked,
				isHost:  r.hostID == c.id,
				created: false,
				peers:   peers,
				weather: r.currentWeather(),
			}
		})
		if ok {
			res := <-resCh
			c.tr.SendReliableJSON(map[string]any{
				"t":       "join_res",
				"reqId":   reqID,
				"ok":      true,
				"room":    res.room,
				"title":   res.title,
				"locked":  res.locked,
				"isHost":  res.isHost,
				"created": false,
				"peers":   res.peers,
				"weather": res.weather,
			})
			return
		}
	}

	// Atomically validate & join target room BEFORE leaving old room, so a wrong password
	// never strands the player outside their current room.
	newRoom, res := c.engine.tryJoinRoom(slug, c, pwd, title)
	if !res.ok || newRoom == nil {
		c.tr.SendReliableJSON(map[string]any{
			"t":      "join_res",
			"reqId":  reqID,
			"ok":     false,
			"error":  res.errCode,
			"room":   slug,
			"title":  res.title,
			"locked": res.locked,
			"isHost": false,
		})
		return
	}

	c.roomMu.Lock()
	if c.evicted {
		c.roomMu.Unlock()
		c.engine.leaveRoomSync(newRoom, c)
		return
	}
	c.currentRoom = newRoom
	c.roomMu.Unlock()

	if oldRoom != nil && oldRoom != newRoom {
		c.engine.leaveRoomSync(oldRoom, c)
	}

	c.tr.SendReliableJSON(map[string]any{
		"t":       "join_res",
		"reqId":   reqID,
		"ok":      true,
		"room":    res.room,
		"title":   res.title,
		"locked":  res.locked,
		"isHost":  res.isHost,
		"created": res.created,
		"peers":   res.peers,
		"weather": res.weather,
	})
}

func (c *worldClient) handleSetTitle(rawTitle string) {
	rm := c.getRoom()
	if rm == nil {
		return
	}
	c.engine.execOnExistingRoom(rm, func(r *worldRoom) {
		p, ok := r.members[c.id]
		if !ok || p.client != c || r.hostID != c.id || r.slug == "global" {
			return
		}
		nextTitle := sanitizeRoomTitle(rawTitle, r.slug)
		if nextTitle == r.title {
			return
		}
		r.title = nextTitle
		r.broadcastRoomInfo()
		r.syncLobby()
	})
}

func (c *worldClient) handleProfile(rawName string, colorIdx, avatarIdx, kos *int) {
	if rawName != "" {
		c.name = sanitizeDisplayName(rawName, c.name, 24)
	}
	if colorIdx != nil {
		c.colorIdx = *colorIdx
	}
	if avatarIdx != nil {
		c.avatarIdx = *avatarIdx
	}
	if kos != nil && *kos >= 0 {
		c.kos = *kos
	}

	name, col, av, k := c.name, c.colorIdx, c.avatarIdx, c.kos
	rm := c.getRoom()
	if rm == nil {
		return
	}
	c.engine.execOnExistingRoom(rm, func(r *worldRoom) {
		p, ok := r.members[c.id]
		if !ok || p.client != c {
			return
		}
		p.name = name
		p.colorIdx = col
		p.avatarIdx = av
		p.kos = k

		msg, _ := json.Marshal(map[string]any{
			"t":         "peer_profile",
			"id":        c.id,
			"name":      name,
			"colorIdx":  col,
			"avatarIdx": av,
			"kos":       k,
		})
		r.broadcastReliable(msg, c.id)
	})
}

func (c *worldClient) handleCustomAvatar(dataURL *string) {
	var clean *string
	if dataURL != nil && *dataURL != "" {
		s := *dataURL
		if len(s) > MaxCustomAvatarBytes {
			return
		}
		clean = &s
	}
	c.customAvatar = clean

	rm := c.getRoom()
	if rm == nil {
		return
	}
	c.engine.execOnExistingRoom(rm, func(r *worldRoom) {
		p, ok := r.members[c.id]
		if !ok || p.client != c {
			return
		}
		if clean != nil {
			cp := *clean
			p.customAvatar = &cp
		} else {
			p.customAvatar = nil
		}
		msg, _ := json.Marshal(map[string]any{
			"t":       "peer_avatar",
			"id":      c.id,
			"dataUrl": p.customAvatar,
		})
		r.broadcastReliable(msg, c.id)
	})
}

func (c *worldClient) handleCustomSkin(skin json.RawMessage) {
	var clean json.RawMessage
	trimmed := strings.TrimSpace(string(skin))
	if trimmed != "" && trimmed != "null" {
		if len(trimmed) > MaxCustomSkinBytes {
			return
		}
		clean = append(json.RawMessage(nil), []byte(trimmed)...)
	}
	c.customSkin = clean

	rm := c.getRoom()
	if rm == nil {
		return
	}
	c.engine.execOnExistingRoom(rm, func(r *worldRoom) {
		p, ok := r.members[c.id]
		if !ok || p.client != c {
			return
		}
		if len(clean) > 0 {
			p.customSkin = append(json.RawMessage(nil), clean...)
		} else {
			p.customSkin = nil
		}
		var skinField any
		if len(p.customSkin) > 0 {
			skinField = p.customSkin
		}
		msg, _ := json.Marshal(map[string]any{
			"t":    "peer_skin",
			"id":   c.id,
			"skin": skinField,
		})
		r.broadcastReliable(msg, c.id)
	})
}

func (c *worldClient) handleOpenWorldPose(raw []byte) {
	var pose map[string]any
	if err := json.Unmarshal(raw, &pose); err != nil {
		return
	}
	delete(pose, "t")
	delete(pose, "id")
	c.ow = cloneMap(pose)

	rm := c.getRoom()
	if rm == nil {
		return
	}
	c.engine.execOnExistingRoom(rm, func(r *worldRoom) {
		p, ok := r.members[c.id]
		if !ok || p.client != c {
			return
		}
		edge := p.ow == nil ||
			owBoolFlag(p.ow, "f") != owBoolFlag(pose, "f") ||
			owBoolFlag(p.ow, "of") != owBoolFlag(pose, "of") ||
			owBoolFlag(p.ow, "freeRoam") != owBoolFlag(pose, "freeRoam") ||
			owBoolFlag(p.ow, "onFoot") != owBoolFlag(pose, "onFoot") ||
			owBoolFlag(pose, "st")
		changed := edge || !owPoseMeaningfullyEqual(p.ow, pose)
		p.ow = pose
		if edge {
			p.owDirty = false
			if out := marshalPeerOW(p.id, pose); out != nil {
				r.broadcastReliable(out, c.id)
			}
		} else if changed {
			p.owDirty = true
		}
	})
}

func (c *worldClient) handleWorldEvent(kind string, rawPayload json.RawMessage, rawFull []byte) {
	if len(rawFull) > MaxEventPayloadBytes {
		return
	}
	payloadBytes := rawPayload
	if len(payloadBytes) == 0 || string(payloadBytes) == "null" {
		// Fallback if sender placed fields at top level instead of nested under "payload".
		var m map[string]any
		if err := json.Unmarshal(rawFull, &m); err != nil {
			return
		}
		delete(m, "t")
		delete(m, "kind")
		payloadBytes, _ = json.Marshal(m)
	}

	var payloadObj any
	if err := json.Unmarshal(payloadBytes, &payloadObj); err != nil {
		return
	}

	st := nowMs()
	rm := c.getRoom()
	if rm == nil {
		return
	}

	c.engine.execOnExistingRoom(rm, func(r *worldRoom) {
		p, ok := r.members[c.id]
		if !ok || p.client != c {
			return
		}

		// Cache room weather authoritatively so late joiners immediately sync weather.
		if kind == "weather" {
			if wm, ok := payloadObj.(map[string]any); ok {
				cached := cloneMap(wm)
				cached["from"] = c.id
				if _, hasName := cached["fromName"]; !hasName {
					cached["fromName"] = p.name
				}
				cached["st"] = st
				if _, hasTS := cached["ts"]; !hasTS {
					cached["ts"] = st
				}
				r.weather = cached
				if durVal, ok := cached["durationMs"].(float64); ok && durVal > 0 {
					r.weatherExpMs = st + int64(durVal)
				} else {
					r.weatherExpMs = 0
				}
				payloadObj = cached
			}
		}

		msg, err := json.Marshal(map[string]any{
			"t":       "ev",
			"kind":    kind,
			"from":    c.id,
			"payload": payloadObj,
			"st":      st,
		})
		if err != nil {
			return
		}
		r.broadcastReliable(msg, c.id)
	})
}

func owBoolFlag(m map[string]any, key string) bool {
	if m == nil {
		return false
	}
	switch v := m[key].(type) {
	case bool:
		return v
	case float64:
		return v != 0
	default:
		return false
	}
}

// riderStateMeaningfullyEqual compares two 34-byte rider state packets ignoring
// per-packet monotonic metadata: byte 27 (seq) and bytes 28..31 (sender timestamp).
func riderStateMeaningfullyEqual(a, b [RiderStateBytes]byte) bool {
	for i := 0; i < 27; i++ {
		if a[i] != b[i] {
			return false
		}
	}
	for i := 32; i < RiderStateBytes; i++ {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

// owPoseMeaningfullyEqual compares two open-world / on-foot pose maps ignoring
// volatile timestamps ("ts") and one-shot stop-edge markers ("st").
func owPoseMeaningfullyEqual(a, b map[string]any) bool {
	if a == nil || b == nil {
		return a == nil && b == nil
	}
	countA := 0
	for k, va := range a {
		if k == "ts" || k == "st" {
			continue
		}
		countA++
		vb, ok := b[k]
		if !ok || !jsonScalarEqual(va, vb) {
			return false
		}
	}
	countB := 0
	for k := range b {
		if k == "ts" || k == "st" {
			continue
		}
		countB++
	}
	return countA == countB
}

func jsonScalarEqual(a, b any) bool {
	if a == nil || b == nil {
		return a == nil && b == nil
	}
	switch va := a.(type) {
	case float64:
		vb, ok := b.(float64)
		return ok && va == vb
	case bool:
		vb, ok := b.(bool)
		return ok && va == vb
	case string:
		vb, ok := b.(string)
		return ok && va == vb
	default:
		return false
	}
}

func cloneMap(src map[string]any) map[string]any {
	if src == nil {
		return nil
	}
	dst := make(map[string]any, len(src))
	for k, v := range src {
		dst[k] = v
	}
	return dst
}
