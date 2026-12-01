package realtime

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/gorilla/websocket"
)

// ArcadeRoomPresence mirrors frontend ArcadeRoomPresence strictly.
type ArcadeRoomPresence struct {
	RoomID     string   `json:"roomId"`
	GameID     string   `json:"gameId"`
	HumanCount int      `json:"humanCount"`
	HumanNames []string `json:"humanNames"`
}

// ArcadePeerState mirrors frontend ArcadePeerStatePacket.
type ArcadePeerState struct {
	ID     string          `json:"id"`
	Name   string          `json:"name"`
	RoomID string          `json:"roomId"`
	GameID string          `json:"gameId"`
	TS     int64           `json:"ts"`
	CTS    float64         `json:"cts,omitempty"`
	Snow   json.RawMessage `json:"snow,omitempty"`
	CS     json.RawMessage `json:"cs,omitempty"`
}

// ArcadeStats exposes live metrics for /api/realtime/stats.
type ArcadeStats struct {
	Online  int            `json:"online"`
	InRooms int            `json:"inRooms"`
	Rooms   map[string]int `json:"rooms"`
}

type arcadeRoomSpec struct {
	RoomID string
	GameID string
}

var arcadeKnownRooms = []arcadeRoomSpec{
	{RoomID: "snow-1", GameID: "snowball"},
	{RoomID: "snow-2", GameID: "snowball"},
	{RoomID: "snow-3", GameID: "snowball"},
	{RoomID: "cs-1", GameID: "cs16"},
	{RoomID: "cs-2", GameID: "cs16"},
	{RoomID: "cs-3", GameID: "cs16"},
}

type arcadeMember struct {
	client    *arcadeClient
	id        string
	name      string
	joinedSeq uint64
	state     *ArcadePeerState
}

type arcadeClient struct {
	engine *ArcadeEngine
	tr     *connTransport
	id     string

	mu          sync.Mutex
	name        string
	currentRoom *arcadeRoom
	evicted     bool
}

func (c *arcadeClient) getName() string {
	c.mu.Lock()
	n := c.name
	c.mu.Unlock()
	return n
}

func (c *arcadeClient) getRoom() *arcadeRoom {
	c.mu.Lock()
	r := c.currentRoom
	c.mu.Unlock()
	return r
}

type arcadeStateUpdate struct {
	client *arcadeClient
	name   string
	snow   json.RawMessage
	cs     json.RawMessage
	ts     int64
	cts    float64
}

type arcadeJoinResult struct {
	roomID string
	gameID string
	seed   uint32
	hostID string
	peers  []ArcadePeerState
}

// arcadeRoom is a dedicated Room-Actor goroutine for one of the 6 Victoria Arcade rooms.
type arcadeRoom struct {
	engine *ArcadeEngine
	roomID string
	gameID string

	cmdCh   chan func(*arcadeRoom)
	stateCh chan arcadeStateUpdate
	done    chan struct{}

	// Owned exclusively by the room actor goroutine.
	members     map[string]*arcadeMember
	hostID      string
	seed        uint32
	nextJoinSeq uint64
	stateDirty  bool
}

// ArcadeEngine is the authoritative Victoria Arcade Room-Actor engine for /ws/arcade.
type ArcadeEngine struct {
	rooms map[string]*arcadeRoom

	presenceMu sync.RWMutex
	presence   map[string]ArcadeRoomPresence

	sessionsMu sync.RWMutex
	sessions   map[string]*arcadeClient

	closed atomic.Bool
	stopCh chan struct{}
}

func NewArcadeEngine() *ArcadeEngine {
	e := &ArcadeEngine{
		rooms:    make(map[string]*arcadeRoom, len(arcadeKnownRooms)),
		presence: make(map[string]ArcadeRoomPresence, len(arcadeKnownRooms)),
		sessions: make(map[string]*arcadeClient),
		stopCh:   make(chan struct{}),
	}
	for _, spec := range arcadeKnownRooms {
		e.presence[spec.RoomID] = ArcadeRoomPresence{
			RoomID:     spec.RoomID,
			GameID:     spec.GameID,
			HumanCount: 0,
			HumanNames: []string{},
		}
		rm := &arcadeRoom{
			engine:  e,
			roomID:  spec.RoomID,
			gameID:  spec.GameID,
			cmdCh:   make(chan func(*arcadeRoom), 256),
			stateCh: make(chan arcadeStateUpdate, 512),
			done:    make(chan struct{}),
			members: make(map[string]*arcadeMember),
		}
		e.rooms[spec.RoomID] = rm
		go rm.run()
	}
	return e
}

func (e *ArcadeEngine) Close() {
	if !e.closed.CompareAndSwap(false, true) {
		return
	}
	close(e.stopCh)

	e.sessionsMu.RLock()
	clients := make([]*arcadeClient, 0, len(e.sessions))
	for _, c := range e.sessions {
		clients = append(clients, c)
	}
	e.sessionsMu.RUnlock()

	for _, c := range clients {
		c.tr.Close()
	}
}

func computeArcadeRoomSeed(roomID string, nowMilli int64) uint32 {
	window := nowMilli / ArcadeSeedWindowMs
	seed := fnv1a32(fmt.Sprintf("%s:%d", roomID, window))
	if seed == 0 {
		seed = 1
	}
	return seed
}

func (r *arcadeRoom) run() {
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
		case upd := <-r.stateCh:
			r.applyStateUpdate(upd)
		case <-ticker.C:
		drainLoop:
			for {
				select {
				case upd := <-r.stateCh:
					r.applyStateUpdate(upd)
				default:
					break drainLoop
				}
			}
			r.flushStates()
		}
	}
}

func (r *arcadeRoom) exec(fn func(*arcadeRoom)) bool {
	if r == nil || r.engine.closed.Load() {
		return false
	}
	select {
	case r.cmdCh <- fn:
		return true
	case <-r.done:
		return false
	case <-r.engine.stopCh:
		return false
	}
}

func (r *arcadeRoom) applyStateUpdate(upd arcadeStateUpdate) {
	m, ok := r.members[upd.client.id]
	if !ok || m.client != upd.client {
		return
	}
	if upd.name != "" {
		m.name = upd.name
	}
	unchanged := m.state != nil &&
		m.state.Name == m.name &&
		bytes.Equal(m.state.Snow, upd.snow) &&
		bytes.Equal(m.state.CS, upd.cs)
	m.state = &ArcadePeerState{
		ID:     m.id,
		Name:   m.name,
		RoomID: r.roomID,
		GameID: r.gameID,
		TS:     upd.ts,
		CTS:    upd.cts,
		Snow:   upd.snow,
		CS:     upd.cs,
	}
	if !unchanged {
		r.stateDirty = true
	}
}

func (r *arcadeRoom) flushStates() {
	if !r.stateDirty {
		return
	}
	r.stateDirty = false
	if len(r.members) < 2 {
		return
	}

	// Build sorted snapshot of members that have published state.
	allStates := make([]ArcadePeerState, 0, len(r.members))
	for _, m := range r.members {
		if m.state != nil {
			allStates = append(allStates, *m.state)
		}
	}
	if len(allStates) == 0 {
		return
	}
	sort.Slice(allStates, func(i, j int) bool { return allStates[i].ID < allStates[j].ID })

	for _, recipient := range r.members {
		peers := make([]ArcadePeerState, 0, len(allStates))
		for _, st := range allStates {
			if st.ID == recipient.id {
				continue
			}
			peers = append(peers, st)
		}
		if len(peers) == 0 {
			continue
		}
		raw, err := json.Marshal(map[string]any{
			"t":      "room_states",
			"roomId": r.roomID,
			"peers":  peers,
		})
		if err != nil {
			continue
		}
		recipient.client.tr.SendCoalescedStateJSON(raw)
	}
}

func (r *arcadeRoom) electHost() string {
	var best *arcadeMember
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

func (r *arcadeRoom) syncPresenceAndBroadcast() {
	names := make([]string, 0, len(r.members))
	ordered := make([]*arcadeMember, 0, len(r.members))
	for _, m := range r.members {
		ordered = append(ordered, m)
	}
	sort.Slice(ordered, func(i, j int) bool {
		if ordered[i].joinedSeq != ordered[j].joinedSeq {
			return ordered[i].joinedSeq < ordered[j].joinedSeq
		}
		return ordered[i].id < ordered[j].id
	})
	for _, m := range ordered {
		names = append(names, m.name)
	}

	r.engine.updatePresenceAndBroadcast(ArcadeRoomPresence{
		RoomID:     r.roomID,
		GameID:     r.gameID,
		HumanCount: len(names),
		HumanNames: names,
	})
}

func (r *arcadeRoom) handleJoin(c *arcadeClient, name string) arcadeJoinResult {
	if existing, ok := r.members[c.id]; ok && existing.client != c {
		existing.client.tr.Close()
		delete(r.members, c.id)
		r.broadcastPeerLeave(c.id)
	}

	if len(r.members) == 0 || r.seed == 0 {
		r.seed = computeArcadeRoomSeed(r.roomID, nowMs())
	}

	r.nextJoinSeq++
	r.members[c.id] = &arcadeMember{
		client:    c,
		id:        c.id,
		name:      name,
		joinedSeq: r.nextJoinSeq,
	}
	if r.hostID == "" || r.members[r.hostID] == nil {
		r.hostID = c.id
	}

	peers := make([]ArcadePeerState, 0, len(r.members))
	for id, m := range r.members {
		if id == c.id {
			continue
		}
		if m.state != nil {
			peers = append(peers, *m.state)
		} else {
			peers = append(peers, ArcadePeerState{
				ID:     m.id,
				Name:   m.name,
				RoomID: r.roomID,
				GameID: r.gameID,
				TS:     nowMs(),
			})
		}
	}
	sort.Slice(peers, func(i, j int) bool { return peers[i].ID < peers[j].ID })

	r.syncPresenceAndBroadcast()

	return arcadeJoinResult{
		roomID: r.roomID,
		gameID: r.gameID,
		seed:   r.seed,
		hostID: r.hostID,
		peers:  peers,
	}
}

func (r *arcadeRoom) broadcastPeerLeave(leftID string) {
	msg, _ := json.Marshal(map[string]any{
		"t":      "peer_leave",
		"roomId": r.roomID,
		"id":     leftID,
		"hostId": r.hostID,
	})
	for id, m := range r.members {
		if id == leftID {
			continue
		}
		m.client.tr.SendReliableRaw(msg)
	}
}

func (r *arcadeRoom) handleLeave(c *arcadeClient) {
	existing, ok := r.members[c.id]
	if !ok || existing.client != c {
		return
	}
	delete(r.members, c.id)
	if len(r.members) == 0 {
		r.hostID = ""
		r.seed = 0
		r.stateDirty = false
	} else {
		if r.hostID == c.id {
			r.hostID = r.electHost()
		}
		r.broadcastPeerLeave(c.id)
	}
	r.syncPresenceAndBroadcast()
}

func (e *ArcadeEngine) PresenceSnapshot() map[string]ArcadeRoomPresence {
	e.presenceMu.RLock()
	out := make(map[string]ArcadeRoomPresence, len(e.presence))
	for k, v := range e.presence {
		names := make([]string, len(v.HumanNames))
		copy(names, v.HumanNames)
		out[k] = ArcadeRoomPresence{
			RoomID:     v.RoomID,
			GameID:     v.GameID,
			HumanCount: v.HumanCount,
			HumanNames: names,
		}
	}
	e.presenceMu.RUnlock()
	return out
}

func (e *ArcadeEngine) updatePresenceAndBroadcast(p ArcadeRoomPresence) {
	e.presenceMu.Lock()
	e.presence[p.RoomID] = p
	e.presenceMu.Unlock()

	raw, err := json.Marshal(map[string]any{
		"t":        "presence",
		"presence": e.PresenceSnapshot(),
	})
	if err != nil {
		return
	}

	e.sessionsMu.RLock()
	clients := make([]*arcadeClient, 0, len(e.sessions))
	for _, c := range e.sessions {
		clients = append(clients, c)
	}
	e.sessionsMu.RUnlock()

	for _, c := range clients {
		c.tr.SendReliableRaw(raw)
	}
}

// Stats returns live Arcade metrics for /api/realtime/stats.
func (e *ArcadeEngine) Stats() ArcadeStats {
	e.presenceMu.RLock()
	rooms := make(map[string]int, len(e.presence))
	inRooms := 0
	for id, p := range e.presence {
		rooms[id] = p.HumanCount
		inRooms += p.HumanCount
	}
	e.presenceMu.RUnlock()

	e.sessionsMu.RLock()
	online := len(e.sessions)
	e.sessionsMu.RUnlock()

	return ArcadeStats{
		Online:  online,
		InRooms: inRooms,
		Rooms:   rooms,
	}
}

// ServeWS handles GET /ws/arcade?cid=<id>&name=<name>
func (e *ArcadeEngine) ServeWS(w http.ResponseWriter, r *http.Request) {
	if e.closed.Load() {
		http.Error(w, "service unavailable", http.StatusServiceUnavailable)
		return
	}

	q := r.URL.Query()
	cid := sanitizeClientID(q.Get("cid"), "arc")
	name := sanitizeDisplayName(q.Get("name"), fallbackPlayerName(cid), 16)

	conn, err := wsUpgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}

	c := &arcadeClient{
		engine: e,
		tr:     newConnTransport(conn),
		id:     cid,
		name:   name,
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

	// Immediately send authoritative welcome + full 6-room presence snapshot.
	c.tr.SendReliableJSON(map[string]any{
		"t":        "welcome",
		"id":       c.id,
		"st":       nowMs(),
		"presence": e.PresenceSnapshot(),
	})

	c.readPump()
}

func (c *arcadeClient) evict() {
	c.mu.Lock()
	c.evicted = true
	rm := c.currentRoom
	c.currentRoom = nil
	c.mu.Unlock()

	c.tr.Close()
	if rm != nil {
		c.engine.leaveRoomSync(rm, c)
	}
}

func (e *ArcadeEngine) leaveRoomSync(r *arcadeRoom, c *arcadeClient) {
	if r == nil {
		return
	}
	done := make(chan struct{}, 1)
	if r.exec(func(rm *arcadeRoom) {
		rm.handleLeave(c)
		done <- struct{}{}
	}) {
		<-done
	}
}

func (e *ArcadeEngine) cleanupClient(c *arcadeClient) {
	c.mu.Lock()
	rm := c.currentRoom
	c.currentRoom = nil
	c.mu.Unlock()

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

func (c *arcadeClient) readPump() {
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

		if msgType != websocket.TextMessage {
			continue
		}
		c.handleMessage(raw)
	}
}

func (c *arcadeClient) handleMessage(raw []byte) {
	var env struct {
		T      string          `json:"t"`
		TS     any             `json:"ts"`
		CTS    float64         `json:"cts"`
		Name   string          `json:"name"`
		RoomID string          `json:"roomId"`
		GameID string          `json:"gameId"`
		Snow   json.RawMessage `json:"snow"`
		CS     json.RawMessage `json:"cs"`
		Event  json.RawMessage `json:"event"`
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

	case "set_name":
		nextName := sanitizeDisplayName(env.Name, fallbackPlayerName(c.id), 16)
		c.mu.Lock()
		changed := c.name != nextName
		c.name = nextName
		rm := c.currentRoom
		c.mu.Unlock()

		if changed && rm != nil {
			rm.exec(func(r *arcadeRoom) {
				m, ok := r.members[c.id]
				if !ok || m.client != c {
					return
				}
				m.name = nextName
				if m.state != nil {
					m.state.Name = nextName
				}
				r.syncPresenceAndBroadcast()
			})
		}

	case "join":
		targetRoomID := strings.TrimSpace(env.RoomID)
		targetRoom := c.engine.rooms[targetRoomID]
		if targetRoom == nil {
			c.tr.SendReliableJSON(map[string]any{
				"t":      "room_error",
				"error":  "invalid_room",
				"roomId": targetRoomID,
			})
			return
		}

		oldRoom := c.getRoom()
		if oldRoom != nil && oldRoom != targetRoom {
			c.mu.Lock()
			if c.currentRoom == oldRoom {
				c.currentRoom = nil
			}
			c.mu.Unlock()
			c.engine.leaveRoomSync(oldRoom, c)
		}

		resCh := make(chan arcadeJoinResult, 1)
		name := c.getName()
		if !targetRoom.exec(func(r *arcadeRoom) {
			resCh <- r.handleJoin(c, name)
		}) {
			return
		}
		res := <-resCh

		c.mu.Lock()
		if c.evicted {
			c.mu.Unlock()
			c.engine.leaveRoomSync(targetRoom, c)
			return
		}
		c.currentRoom = targetRoom
		c.mu.Unlock()

		c.tr.SendReliableJSON(map[string]any{
			"t":      "room_joined",
			"roomId": res.roomID,
			"gameId": res.gameID,
			"seed":   res.seed,
			"hostId": res.hostID,
			"peers":  res.peers,
		})

	case "leave":
		c.mu.Lock()
		rm := c.currentRoom
		c.currentRoom = nil
		c.mu.Unlock()
		if rm != nil {
			c.engine.leaveRoomSync(rm, c)
		}

	case "state":
		rm := c.getRoom()
		if rm == nil || (env.RoomID != "" && env.RoomID != rm.roomID) {
			return
		}
		var snowCopy, csCopy json.RawMessage
		if len(env.Snow) > 0 && string(env.Snow) != "null" {
			snowCopy = append(json.RawMessage(nil), env.Snow...)
		}
		if len(env.CS) > 0 && string(env.CS) != "null" {
			csCopy = append(json.RawMessage(nil), env.CS...)
		}
		select {
		case rm.stateCh <- arcadeStateUpdate{
			client: c,
			name:   c.getName(),
			snow:   snowCopy,
			cs:     csCopy,
			ts:     nowMs(),
			cts:    env.CTS,
		}:
		case <-rm.done:
		default:
		}

	case "ev":
		rm := c.getRoom()
		if rm == nil || len(env.Event) == 0 || len(env.Event) > MaxEventPayloadBytes {
			return
		}
		evCopy := append(json.RawMessage(nil), env.Event...)
		rm.exec(func(r *arcadeRoom) {
			m, ok := r.members[c.id]
			if !ok || m.client != c {
				return
			}
			msg, err := json.Marshal(map[string]any{
				"t":     "ev",
				"from":  c.id,
				"event": evCopy,
			})
			if err != nil {
				return
			}
			for id, peer := range r.members {
				if id == c.id {
					continue
				}
				peer.client.tr.SendReliableRaw(msg)
			}
		})
	}
}
