package realtime_test

import (
	"bytes"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gorilla/websocket"

	"vibe-moto-server/internal/realtime"
)

func newTestRealtimeServer(t *testing.T) (*httptest.Server, *realtime.WorldEngine, *realtime.ArcadeEngine) {
	t.Helper()
	we := realtime.NewWorldEngine()
	ae := realtime.NewArcadeEngine()

	mux := http.NewServeMux()
	mux.HandleFunc("/ws/world", we.ServeWS)
	mux.HandleFunc("/ws/arcade", ae.ServeWS)
	mux.HandleFunc("/api/realtime/stats", func(w http.ResponseWriter, r *http.Request) {
		ws := we.Stats()
		as := ae.Stats()
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"ok":           true,
			"world":        ws,
			"arcade":       as,
			"worldRooms":   ws.Rooms,
			"worldOnline":  ws.Online,
			"arcadeOnline": as.Online,
			"arcadeRooms":  as.Rooms,
		})
	})

	ts := httptest.NewServer(mux)
	t.Cleanup(func() {
		we.Close()
		ae.Close()
		ts.Close()
	})
	return ts, we, ae
}

func dialWS(t *testing.T, ts *httptest.Server, pathAndQuery string) *websocket.Conn {
	t.Helper()
	wsURL := "ws" + strings.TrimPrefix(ts.URL, "http") + pathAndQuery
	conn, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatalf("dial %s failed: %v", pathAndQuery, err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	return conn
}

func readJSONUntil(t *testing.T, conn *websocket.Conn, timeout time.Duration, match func(map[string]any) bool) map[string]any {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for {
		_ = conn.SetReadDeadline(deadline)
		mt, raw, err := conn.ReadMessage()
		if err != nil {
			t.Fatalf("readJSONUntil timed out/errored: %v", err)
		}
		if mt != websocket.TextMessage {
			continue
		}
		var m map[string]any
		if err := json.Unmarshal(raw, &m); err != nil {
			continue
		}
		if match(m) {
			return m
		}
	}
}

func readBinaryUntil(t *testing.T, conn *websocket.Conn, timeout time.Duration, match func([]byte) bool) []byte {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for {
		_ = conn.SetReadDeadline(deadline)
		mt, raw, err := conn.ReadMessage()
		if err != nil {
			t.Fatalf("readBinaryUntil timed out/errored: %v", err)
		}
		if mt != websocket.BinaryMessage {
			continue
		}
		if match(raw) {
			return raw
		}
	}
}

func makeRiderStateFrame(tag byte) []byte {
	buf := make([]byte, 1+realtime.RiderStateBytes)
	buf[0] = realtime.OpClientRiderState
	for i := 1; i < len(buf); i++ {
		buf[i] = tag + byte(i)
	}
	return buf
}

func TestWorldSnapshotBinaryFramesAndEvents(t *testing.T) {
	ts, we, _ := newTestRealtimeServer(t)

	// 1. Alice joins global
	alice := dialWS(t, ts, "/ws/world?cid=alice&name=Alice&room=global&color=2&avatar=4")
	wA := readJSONUntil(t, alice, 2*time.Second, func(m map[string]any) bool { return m["t"] == "welcome" })
	if wA["id"] != "alice" || wA["room"] != "global" || wA["locked"] != false || wA["isHost"] != true {
		t.Fatalf("unexpected alice welcome: %+v", wA)
	}

	// Ping / Pong clock sync
	if err := alice.WriteJSON(map[string]any{"t": "ping", "ts": 12345.67}); err != nil {
		t.Fatal(err)
	}
	pong := readJSONUntil(t, alice, 2*time.Second, func(m map[string]any) bool { return m["t"] == "pong" })
	if pong["ts"].(float64) != 12345.67 || pong["st"].(float64) <= 0 {
		t.Fatalf("unexpected pong: %+v", pong)
	}

	// Alice updates profile, custom avatar, custom skin, ow pose, weather, and binary state
	_ = alice.WriteJSON(map[string]any{"t": "profile", "name": "AlicePro", "colorIdx": 5, "avatarIdx": 7, "kos": 3})
	avatarURL := "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg=="
	_ = alice.WriteJSON(map[string]any{"t": "custom_avatar", "dataUrl": avatarURL})
	_ = alice.WriteJSON(map[string]any{"t": "custom_skin", "skin": map[string]any{"jacket": "#ff0055", "accessory": "halo"}})
	_ = alice.WriteJSON(map[string]any{"t": "ow", "f": true, "of": true, "fx": 12.5, "fy": 2.0, "fs": 340.0})
	_ = alice.WriteJSON(map[string]any{
		"t": "weather",
		"payload": map[string]any{
			"weather":    "rain",
			"durationMs": 60000,
		},
	})
	aliceState := makeRiderStateFrame(0x30)
	if err := alice.WriteMessage(websocket.BinaryMessage, aliceState); err != nil {
		t.Fatal(err)
	}

	// Give the room actor a moment to ingest all messages before Bob connects
	time.Sleep(80 * time.Millisecond)

	// 2. Bob joins global -> 0ms welcome must contain Alice's full hydrated state & cached weather
	bob := dialWS(t, ts, "/ws/world?cid=bob&name=Bob&room=global&color=1&avatar=2")
	wB := readJSONUntil(t, bob, 2*time.Second, func(m map[string]any) bool { return m["t"] == "welcome" })
	peers := wB["peers"].([]any)
	if len(peers) != 1 {
		t.Fatalf("expected 1 peer in bob welcome, got %+v", peers)
	}
	p0 := peers[0].(map[string]any)
	if p0["id"] != "alice" || p0["name"] != "AlicePro" || int(p0["kos"].(float64)) != 3 {
		t.Fatalf("unexpected hydrated peer profile: %+v", p0)
	}
	if p0["customAvatar"] != avatarURL {
		t.Fatalf("expected hydrated customAvatar, got %+v", p0["customAvatar"])
	}
	if p0["customSkin"].(map[string]any)["jacket"] != "#ff0055" {
		t.Fatalf("expected hydrated customSkin, got %+v", p0["customSkin"])
	}
	if p0["ow"].(map[string]any)["fx"].(float64) != 12.5 {
		t.Fatalf("expected hydrated ow pose, got %+v", p0["ow"])
	}
	decodedState, err := base64.StdEncoding.DecodeString(p0["stateB64"].(string))
	if err != nil || !bytes.Equal(decodedState, aliceState[1:]) {
		t.Fatalf("expected hydrated stateB64 matching aliceState, err=%v got=%x want=%x", err, decodedState, aliceState[1:])
	}
	weatherObj := wB["weather"].(map[string]any)
	if weatherObj["weather"] != "rain" || weatherObj["from"] != "alice" {
		t.Fatalf("expected cached room weather in welcome, got %+v", weatherObj)
	}

	// Alice receives peer_join for Bob
	pj := readJSONUntil(t, alice, 2*time.Second, func(m map[string]any) bool { return m["t"] == "peer_join" })
	if pj["peer"].(map[string]any)["id"] != "bob" {
		t.Fatalf("expected peer_join bob, got %+v", pj)
	}

	// 3. Binary 0x01 -> 0x02 Little-Endian batching & coalescing
	// Alice blasts 3 states rapidly; Bob should receive a 0x02 batch with the latest state (0x77)
	_ = alice.WriteMessage(websocket.BinaryMessage, makeRiderStateFrame(0x55))
	_ = alice.WriteMessage(websocket.BinaryMessage, makeRiderStateFrame(0x66))
	latestAlice := makeRiderStateFrame(0x77)
	_ = alice.WriteMessage(websocket.BinaryMessage, latestAlice)

	batch := readBinaryUntil(t, bob, 2*time.Second, func(b []byte) bool {
		return len(b) >= 3 && b[0] == realtime.OpServerStateBatch
	})
	count := binary.LittleEndian.Uint16(batch[1:3])
	if count != 1 {
		t.Fatalf("expected count=1 in 0x02 batch, got %d", count)
	}
	idLen := int(batch[3])
	gotID := string(batch[4 : 4+idLen])
	gotState := batch[4+idLen : 4+idLen+realtime.RiderStateBytes]
	if gotID != "alice" || !bytes.Equal(gotState, latestAlice[1:]) {
		t.Fatalf("unexpected 0x02 entry: id=%q state=%x want=%x", gotID, gotState, latestAlice[1:])
	}

	// 4. Reliable gameplay event broadcast
	_ = bob.WriteJSON(map[string]any{
		"t": "hit",
		"payload": map[string]any{
			"target": "alice",
			"damage": 25,
		},
	})
	ev := readJSONUntil(t, alice, 2*time.Second, func(m map[string]any) bool { return m["t"] == "ev" && m["kind"] == "hit" })
	if ev["from"] != "bob" || ev["st"].(float64) <= 0 || ev["payload"].(map[string]any)["damage"].(float64) != 25 {
		t.Fatalf("unexpected hit ev: %+v", ev)
	}

	// 5. Periodic OW pose batching (peer_ow_batch) & immediate stop-edge bypass (peer_ow)
	_ = alice.WriteJSON(map[string]any{"t": "ow", "f": 1, "of": 1, "fx": 14.0, "fy": 2.0, "fs": 342.0, "fvx": 4.2, "fvs": 2.1, "ts": 1000})
	_ = alice.WriteJSON(map[string]any{"t": "ow", "f": 1, "of": 1, "fx": 15.5, "fy": 2.0, "fs": 343.0, "fvx": 4.2, "fvs": 2.1, "ts": 1033})
	owBatch := readJSONUntil(t, bob, 2*time.Second, func(m map[string]any) bool { return m["t"] == "peer_ow_batch" })
	owPeers := owBatch["peers"].([]any)
	if len(owPeers) != 1 || owPeers[0].(map[string]any)["id"] != "alice" || owPeers[0].(map[string]any)["fx"].(float64) != 15.5 {
		t.Fatalf("unexpected peer_ow_batch: %+v", owBatch)
	}
	// Stop edge (st: 1) must broadcast immediately via reliable peer_ow
	_ = alice.WriteJSON(map[string]any{"t": "ow", "f": 1, "of": 1, "st": 1, "fx": 16.0, "fy": 2.0, "fs": 343.5, "fvx": 0, "fvs": 0, "ts": 1050})
	owStop := readJSONUntil(t, bob, 2*time.Second, func(m map[string]any) bool {
		return m["t"] == "peer_ow" && m["id"] == "alice" && m["fx"].(float64) == 16.0
	})
	if owStop["fvx"].(float64) != 0 {
		t.Fatalf("expected stop-edge fvx=0, got %+v", owStop)
	}

	// 6. Stats check
	st := we.Stats()
	if st.Online != 2 || st.RoomCounts["global"] != 2 {
		t.Fatalf("unexpected world stats: %+v", st)
	}
}

func TestWorldLockedRoomPasswordTitleAndHostHandoff(t *testing.T) {
	ts, _, _ := newTestRealtimeServer(t)

	// Alice creates a locked custom room
	alice := dialWS(t, ts, "/ws/world?cid=alice&name=Alice&room=vip-race&pwd=secret123&title=VIP+Club")
	wA := readJSONUntil(t, alice, 2*time.Second, func(m map[string]any) bool { return m["t"] == "welcome" })
	if wA["room"] != "vip-race" || wA["locked"] != true || wA["isHost"] != true || wA["title"] != "VIP Club" {
		t.Fatalf("unexpected alice locked room welcome: %+v", wA)
	}

	// Bob tries connecting directly to vip-race without password -> receives room_error AND falls back to global (connection stays open)
	bob := dialWS(t, ts, "/ws/world?cid=bob&name=Bob&room=vip-race")
	re := readJSONUntil(t, bob, 2*time.Second, func(m map[string]any) bool { return m["t"] == "room_error" })
	if re["error"] != "password_required" || re["room"] != "vip-race" {
		t.Fatalf("expected password_required room_error, got %+v", re)
	}
	wB := readJSONUntil(t, bob, 2*time.Second, func(m map[string]any) bool { return m["t"] == "welcome" })
	if wB["room"] != "global" {
		t.Fatalf("expected fallback to global, got %+v", wB)
	}

	// Over the SAME connection, Bob attempts join_room with wrong password -> rejected, remains in global
	_ = bob.WriteJSON(map[string]any{"t": "join_room", "reqId": "r1", "room": "vip-race", "pwd": "wrong"})
	jr1 := readJSONUntil(t, bob, 2*time.Second, func(m map[string]any) bool { return m["t"] == "join_res" && m["reqId"] == "r1" })
	if jr1["ok"] != false || jr1["error"] != "wrong_password" || jr1["locked"] != true {
		t.Fatalf("expected wrong_password join_res, got %+v", jr1)
	}

	// Bob retries join_room with correct password -> succeeds
	_ = bob.WriteJSON(map[string]any{"t": "join_room", "reqId": "r2", "room": "vip-race", "pwd": "secret123"})
	jr2 := readJSONUntil(t, bob, 2*time.Second, func(m map[string]any) bool { return m["t"] == "join_res" && m["reqId"] == "r2" })
	if jr2["ok"] != true || jr2["room"] != "vip-race" || jr2["isHost"] != false || len(jr2["peers"].([]any)) != 1 {
		t.Fatalf("expected successful join_res, got %+v", jr2)
	}

	// Host Alice renames room via set_title -> Bob receives room_info
	_ = alice.WriteJSON(map[string]any{"t": "set_title", "title": "Night Sprint"})
	riTitle := readJSONUntil(t, bob, 2*time.Second, func(m map[string]any) bool {
		return m["t"] == "room_info" && m["title"] == "Night Sprint"
	})
	if riTitle["isHost"] != false {
		t.Fatalf("expected bob isHost=false on title update, got %+v", riTitle)
	}

	// Host Alice disconnects -> Bob immediately gets peer_leave AND room_info promoting Bob to host!
	_ = alice.Close()
	pl := readJSONUntil(t, bob, 2*time.Second, func(m map[string]any) bool { return m["t"] == "peer_leave" && m["id"] == "alice" })
	if pl["id"] != "alice" {
		t.Fatalf("expected peer_leave alice, got %+v", pl)
	}
	riHost := readJSONUntil(t, bob, 2*time.Second, func(m map[string]any) bool {
		return m["t"] == "room_info" && m["isHost"] == true
	})
	if riHost["room"] != "vip-race" {
		t.Fatalf("expected host promotion in vip-race, got %+v", riHost)
	}
}

func TestWorldReconnectTakeoverNoGhostAndInstantCleanup(t *testing.T) {
	ts, we, _ := newTestRealtimeServer(t)

	bob := dialWS(t, ts, "/ws/world?cid=bob&name=Bob&room=global")
	_ = readJSONUntil(t, bob, 2*time.Second, func(m map[string]any) bool { return m["t"] == "welcome" })

	alice1 := dialWS(t, ts, "/ws/world?cid=alice_dup&name=Alice1&room=global")
	_ = readJSONUntil(t, alice1, 2*time.Second, func(m map[string]any) bool { return m["t"] == "welcome" })
	_ = readJSONUntil(t, bob, 2*time.Second, func(m map[string]any) bool {
		return m["t"] == "peer_join" && m["peer"].(map[string]any)["id"] == "alice_dup"
	})

	// Same cid reconnects -> old connection alice1 must be smoothly evicted, zero ghost clones!
	alice2 := dialWS(t, ts, "/ws/world?cid=alice_dup&name=Alice2&room=global")
	wA2 := readJSONUntil(t, alice2, 2*time.Second, func(m map[string]any) bool { return m["t"] == "welcome" })
	if len(wA2["peers"].([]any)) != 1 || wA2["peers"].([]any)[0].(map[string]any)["id"] != "bob" {
		t.Fatalf("expected only bob in alice2 welcome (no self ghost), got %+v", wA2["peers"])
	}

	// Verify old connection alice1 gets closed promptly
	_ = alice1.SetReadDeadline(time.Now().Add(2 * time.Second))
	if _, _, err := alice1.ReadMessage(); err == nil {
		// Might read one buffered frame before close; second read must fail
		if _, _, err2 := alice1.ReadMessage(); err2 == nil {
			t.Fatalf("expected old connection alice1 to be closed after takeover")
		}
	}

	// Room count must remain strictly 2 (bob + alice2)
	st := we.Stats()
	if st.Online != 2 || st.RoomCounts["global"] != 2 {
		t.Fatalf("expected exactly 2 players after takeover, got %+v", st)
	}

	// Close alice2 -> instant peer_leave and count drops to 1
	_ = alice2.Close()
	_ = readJSONUntil(t, bob, 2*time.Second, func(m map[string]any) bool { return m["t"] == "peer_leave" && m["id"] == "alice_dup" })

	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if we.Stats().Online == 1 && we.Stats().RoomCounts["global"] == 1 {
			break
		}
		time.Sleep(15 * time.Millisecond)
	}
	if st := we.Stats(); st.Online != 1 || st.RoomCounts["global"] != 1 {
		t.Fatalf("expected instant cleanup to 1 player, got %+v", st)
	}
}

func TestArcadePresenceRoomStatesEventsAndInstantCleanup(t *testing.T) {
	ts, _, ae := newTestRealtimeServer(t)

	// 1. Lobby observer connects -> welcome contains all 6 rooms
	obs := dialWS(t, ts, "/ws/arcade?cid=obs&name=Watcher")
	wObs := readJSONUntil(t, obs, 2*time.Second, func(m map[string]any) bool { return m["t"] == "welcome" })
	pres := wObs["presence"].(map[string]any)
	for _, rid := range []string{"snow-1", "snow-2", "snow-3", "cs-1", "cs-2", "cs-3"} {
		if _, ok := pres[rid]; !ok {
			t.Fatalf("missing arcade room %s in welcome presence: %+v", rid, pres)
		}
	}

	// 2. P1 joins snow-1
	p1 := dialWS(t, ts, "/ws/arcade?cid=p1&name=PlayerOne")
	_ = readJSONUntil(t, p1, 2*time.Second, func(m map[string]any) bool { return m["t"] == "welcome" })
	_ = p1.WriteJSON(map[string]any{"t": "join", "roomId": "snow-1", "gameId": "snowball"})

	j1 := readJSONUntil(t, p1, 2*time.Second, func(m map[string]any) bool { return m["t"] == "room_joined" })
	seed1 := uint32(j1["seed"].(float64))
	if j1["roomId"] != "snow-1" || j1["hostId"] != "p1" || seed1 == 0 {
		t.Fatalf("unexpected p1 room_joined: %+v", j1)
	}

	// Observer sees live presence update for snow-1
	pUpd1 := readJSONUntil(t, obs, 2*time.Second, func(m map[string]any) bool {
		if m["t"] != "presence" {
			return false
		}
		rm := m["presence"].(map[string]any)["snow-1"].(map[string]any)
		return int(rm["humanCount"].(float64)) == 1
	})
	names1 := pUpd1["presence"].(map[string]any)["snow-1"].(map[string]any)["humanNames"].([]any)
	if len(names1) != 1 || names1[0] != "PlayerOne" {
		t.Fatalf("unexpected presence names: %+v", names1)
	}

	// 3. P2 joins snow-1 -> shares exact same deterministic seed & hostId="p1"
	p2 := dialWS(t, ts, "/ws/arcade?cid=p2&name=PlayerTwo")
	_ = readJSONUntil(t, p2, 2*time.Second, func(m map[string]any) bool { return m["t"] == "welcome" })
	_ = p2.WriteJSON(map[string]any{"t": "join", "roomId": "snow-1", "gameId": "snowball"})

	j2 := readJSONUntil(t, p2, 2*time.Second, func(m map[string]any) bool { return m["t"] == "room_joined" })
	if uint32(j2["seed"].(float64)) != seed1 || j2["hostId"] != "p1" || len(j2["peers"].([]any)) != 1 {
		t.Fatalf("unexpected p2 room_joined: %+v", j2)
	}

	// 4. P1 publishes snowball state -> P2 receives room_states on 20Hz tick
	_ = p1.WriteJSON(map[string]any{
		"t":      "state",
		"roomId": "snow-1",
		"gameId": "snowball",
		"snow": map[string]any{
			"alive":     true,
			"color":     "#2ee6d6",
			"kills":     2,
			"totalMass": 145,
			"cells":     []map[string]any{{"id": 1, "x": 100, "y": 200, "vx": 5, "vy": -3, "mass": 145}},
		},
	})
	rs := readJSONUntil(t, p2, 2*time.Second, func(m map[string]any) bool { return m["t"] == "room_states" })
	if rs["roomId"] != "snow-1" {
		t.Fatalf("unexpected room_states: %+v", rs)
	}
	rsPeers := rs["peers"].([]any)
	if len(rsPeers) != 1 || rsPeers[0].(map[string]any)["id"] != "p1" {
		t.Fatalf("unexpected room_states peers: %+v", rsPeers)
	}

	// 5. P1 sends reliable event -> P2 receives immediately
	_ = p1.WriteJSON(map[string]any{
		"t": "ev",
		"event": map[string]any{
			"t":          "snow_eat",
			"roomId":     "snow-1",
			"from":       "p1",
			"victimId":   "bot_1",
			"gainedMass": 35,
		},
	})
	aEv := readJSONUntil(t, p2, 2*time.Second, func(m map[string]any) bool { return m["t"] == "ev" })
	if aEv["from"] != "p1" || aEv["event"].(map[string]any)["t"] != "snow_eat" {
		t.Fatalf("unexpected arcade ev: %+v", aEv)
	}

	// 6. P1 disconnects -> P2 immediately gets peer_leave + host handoff to p2, and Observer sees humanCount drop to 1!
	_ = p1.Close()
	pl := readJSONUntil(t, p2, 2*time.Second, func(m map[string]any) bool { return m["t"] == "peer_leave" })
	if pl["roomId"] != "snow-1" || pl["id"] != "p1" || pl["hostId"] != "p2" {
		t.Fatalf("expected peer_leave with host handoff to p2, got %+v", pl)
	}

	_ = readJSONUntil(t, obs, 2*time.Second, func(m map[string]any) bool {
		if m["t"] != "presence" {
			return false
		}
		rm := m["presence"].(map[string]any)["snow-1"].(map[string]any)
		return int(rm["humanCount"].(float64)) == 1
	})

	// 7. HTTP /api/realtime/stats reflects live arcade state
	resp, err := http.Get(ts.URL + "/api/realtime/stats")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var statsBody map[string]any
	if err := json.NewDecoder(resp.Body).Decode(&statsBody); err != nil {
		t.Fatal(err)
	}
	if statsBody["ok"] != true || int(statsBody["arcadeOnline"].(float64)) != 2 {
		t.Fatalf("unexpected /api/realtime/stats: %+v", statsBody)
	}
	if ae.Stats().Rooms["snow-1"] != 1 {
		t.Fatalf("expected 1 player in snow-1, got %+v", ae.Stats())
	}
}

func TestRealtimeConcurrencyStress(t *testing.T) {
	ts, we, ae := newTestRealtimeServer(t)

	var wg sync.WaitGroup

	// 16 concurrent world clients switching rooms & sending binary frames + events
	for i := 0; i < 16; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			cid := fmt.Sprintf("stress_w_%d", idx%12) // intentional cid overlap for takeover stress
			wsURL := "ws" + strings.TrimPrefix(ts.URL, "http") + fmt.Sprintf("/ws/world?cid=%s&name=R%d&room=global", cid, idx)
			conn, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
			if err != nil {
				return
			}
			defer conn.Close()

			// Drain incoming asynchronously so TCP buffers don't stall
			go func() {
				for {
					if _, _, err := conn.ReadMessage(); err != nil {
						return
					}
				}
			}()

			for step := 0; step < 5; step++ {
				_ = conn.WriteMessage(websocket.BinaryMessage, makeRiderStateFrame(byte(idx+step)))
				_ = conn.WriteJSON(map[string]any{"t": "ow", "f": step%2 == 0, "of": step%2 == 1, "wx": float64(step)})
				if step == 2 {
					_ = conn.WriteJSON(map[string]any{"t": "join_room", "reqId": step, "room": fmt.Sprintf("room-%d", idx%3)})
				}
				time.Sleep(15 * time.Millisecond)
			}
		}(i)
	}

	// 10 concurrent arcade clients joining/leaving rooms and publishing state/events
	arcadeRooms := []string{"snow-1", "snow-2", "cs-1", "cs-2"}
	for i := 0; i < 10; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			cid := fmt.Sprintf("stress_a_%d", idx%8) // intentional cid overlap
			wsURL := "ws" + strings.TrimPrefix(ts.URL, "http") + fmt.Sprintf("/ws/arcade?cid=%s&name=A%d", cid, idx)
			conn, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
			if err != nil {
				return
			}
			defer conn.Close()

			go func() {
				for {
					if _, _, err := conn.ReadMessage(); err != nil {
						return
					}
				}
			}()

			rid := arcadeRooms[idx%len(arcadeRooms)]
			_ = conn.WriteJSON(map[string]any{"t": "join", "roomId": rid})
			for step := 0; step < 4; step++ {
				_ = conn.WriteJSON(map[string]any{"t": "state", "roomId": rid, "cs": map[string]any{"x": step, "y": idx, "alive": true}})
				_ = conn.WriteJSON(map[string]any{"t": "ev", "event": map[string]any{"t": "cs_shot", "roomId": rid, "from": cid}})
				time.Sleep(15 * time.Millisecond)
			}
			_ = conn.WriteJSON(map[string]any{"t": "leave"})
		}(i)
	}

	wg.Wait()

	// Wait briefly for all cleanup goroutines to finish and confirm zero ghost sessions
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		ws := we.Stats()
		as := ae.Stats()
		if ws.Online == 0 && ws.Rooms == 0 && as.Online == 0 && as.InRooms == 0 {
			return
		}
		time.Sleep(25 * time.Millisecond)
	}
	t.Fatalf("expected zero leftover sessions after stress test, got world=%+v arcade=%+v", we.Stats(), ae.Stats())
}

type wsMsg struct {
	mt  int
	raw []byte
}

func startWSReader(conn *websocket.Conn) <-chan wsMsg {
	ch := make(chan wsMsg, 64)
	go func() {
		defer close(ch)
		for {
			mt, raw, err := conn.ReadMessage()
			if err != nil {
				return
			}
			ch <- wsMsg{mt: mt, raw: raw}
		}
	}()
	return ch
}

func waitBinaryFromCh(t *testing.T, ch <-chan wsMsg, timeout time.Duration, match func([]byte) bool) []byte {
	t.Helper()
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	for {
		select {
		case msg, ok := <-ch:
			if !ok {
				t.Fatalf("reader channel closed before matching binary frame")
			}
			if msg.mt == websocket.BinaryMessage && match(msg.raw) {
				return msg.raw
			}
		case <-timer.C:
			t.Fatalf("waitBinaryFromCh timed out after %v", timeout)
		}
	}
}

func waitJSONFromCh(t *testing.T, ch <-chan wsMsg, timeout time.Duration, match func(map[string]any) bool) map[string]any {
	t.Helper()
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	for {
		select {
		case msg, ok := <-ch:
			if !ok {
				t.Fatalf("reader channel closed before matching JSON frame")
			}
			if msg.mt != websocket.TextMessage {
				continue
			}
			var m map[string]any
			if err := json.Unmarshal(msg.raw, &m); err != nil {
				continue
			}
			if match(m) {
				return m
			}
		case <-timer.C:
			t.Fatalf("waitJSONFromCh timed out after %v", timeout)
		}
	}
}

func assertNoMatchingMsgWithin(t *testing.T, ch <-chan wsMsg, dur time.Duration, match func(wsMsg) bool) {
	t.Helper()
	timer := time.NewTimer(dur)
	defer timer.Stop()
	for {
		select {
		case msg, ok := <-ch:
			if !ok {
				return
			}
			if match(msg) {
				t.Fatalf("expected no matching frame within %v, got type=%d payload=%q", dur, msg.mt, string(msg.raw))
			}
		case <-timer.C:
			return
		}
	}
}

func TestWorldAndArcadeServerDeduplication(t *testing.T) {
	ts, _, _ := newTestRealtimeServer(t)

	alice := dialWS(t, ts, "/ws/world?cid=alice&name=Alice&room=global")
	_ = readJSONUntil(t, alice, 2*time.Second, func(m map[string]any) bool { return m["t"] == "welcome" })
	bob := dialWS(t, ts, "/ws/world?cid=bob&name=Bob&room=global")
	_ = readJSONUntil(t, bob, 2*time.Second, func(m map[string]any) bool { return m["t"] == "welcome" })
	_ = readJSONUntil(t, alice, 2*time.Second, func(m map[string]any) bool { return m["t"] == "peer_join" })

	bobCh := startWSReader(bob)

	// 1. Binary rider state dedup: identical core state with different seq (byte 27) & ts (bytes 28..31) must NOT re-broadcast
	frame1 := makeRiderStateFrame(0x40)
	if err := alice.WriteMessage(websocket.BinaryMessage, frame1); err != nil {
		t.Fatal(err)
	}
	_ = waitBinaryFromCh(t, bobCh, 2*time.Second, func(b []byte) bool {
		return len(b) >= 3 && b[0] == realtime.OpServerStateBatch
	})

	frameDup := append([]byte(nil), frame1...)
	frameDup[1+27]++                                           // seq changed
	binary.LittleEndian.PutUint32(frameDup[1+28:1+32], 999999) // ts changed
	if err := alice.WriteMessage(websocket.BinaryMessage, frameDup); err != nil {
		t.Fatal(err)
	}
	assertNoMatchingMsgWithin(t, bobCh, 140*time.Millisecond, func(msg wsMsg) bool {
		return msg.mt == websocket.BinaryMessage && len(msg.raw) >= 3 && msg.raw[0] == realtime.OpServerStateBatch
	})

	// Changing a meaningful tail byte (itemBits at payload offset 33) must broadcast immediately
	frameChanged := append([]byte(nil), frameDup...)
	frameChanged[1+33] ^= 0x01
	if err := alice.WriteMessage(websocket.BinaryMessage, frameChanged); err != nil {
		t.Fatal(err)
	}
	_ = waitBinaryFromCh(t, bobCh, 2*time.Second, func(b []byte) bool {
		return len(b) >= 3 && b[0] == realtime.OpServerStateBatch
	})

	// 2. Open-world pose dedup: identical pose with different ts (or after st: 1 stop-edge) must NOT re-broadcast
	_ = alice.WriteJSON(map[string]any{"t": "ow", "f": 1, "of": 1, "st": 1, "fx": 10.0, "fy": 1.0, "fs": 200.0, "fvx": 0, "fvs": 0, "ts": 1000})
	_ = waitJSONFromCh(t, bobCh, 2*time.Second, func(m map[string]any) bool { return m["t"] == "peer_ow" })

	// Follow-up keepalive without st and with newer ts must be deduplicated
	_ = alice.WriteJSON(map[string]any{"t": "ow", "f": 1, "of": 1, "fx": 10.0, "fy": 1.0, "fs": 200.0, "fvx": 0, "fvs": 0, "ts": 61000})
	assertNoMatchingMsgWithin(t, bobCh, 140*time.Millisecond, func(msg wsMsg) bool {
		if msg.mt != websocket.TextMessage {
			return false
		}
		var m map[string]any
		if err := json.Unmarshal(msg.raw, &m); err != nil {
			return false
		}
		return m["t"] == "peer_ow" || m["t"] == "peer_ow_batch"
	})

	// Meaningful position change must broadcast via peer_ow_batch
	_ = alice.WriteJSON(map[string]any{"t": "ow", "f": 1, "of": 1, "fx": 10.5, "fy": 1.0, "fs": 200.0, "fvx": 1.2, "fvs": 0, "ts": 61033})
	owBatch := waitJSONFromCh(t, bobCh, 2*time.Second, func(m map[string]any) bool { return m["t"] == "peer_ow_batch" })
	if owBatch["peers"].([]any)[0].(map[string]any)["fx"].(float64) != 10.5 {
		t.Fatalf("unexpected ow batch after change: %+v", owBatch)
	}

	// 3. Arcade room state dedup: identical snow/cs payload must NOT re-broadcast room_states
	p1 := dialWS(t, ts, "/ws/arcade?cid=d1&name=D1")
	_ = readJSONUntil(t, p1, 2*time.Second, func(m map[string]any) bool { return m["t"] == "welcome" })
	p2 := dialWS(t, ts, "/ws/arcade?cid=d2&name=D2")
	_ = readJSONUntil(t, p2, 2*time.Second, func(m map[string]any) bool { return m["t"] == "welcome" })
	_ = p1.WriteJSON(map[string]any{"t": "join", "roomId": "cs-1", "gameId": "cs16"})
	_ = readJSONUntil(t, p1, 2*time.Second, func(m map[string]any) bool { return m["t"] == "room_joined" })
	_ = p2.WriteJSON(map[string]any{"t": "join", "roomId": "cs-1", "gameId": "cs16"})
	_ = readJSONUntil(t, p2, 2*time.Second, func(m map[string]any) bool { return m["t"] == "room_joined" })

	p2Ch := startWSReader(p2)

	csState := map[string]any{"t": "state", "roomId": "cs-1", "gameId": "cs16", "cts": 1000, "cs": map[string]any{"x": 1, "y": 2, "alive": true}}
	_ = p1.WriteJSON(csState)
	_ = waitJSONFromCh(t, p2Ch, 2*time.Second, func(m map[string]any) bool { return m["t"] == "room_states" })

	csStateDup := map[string]any{"t": "state", "roomId": "cs-1", "gameId": "cs16", "cts": 2000, "cs": map[string]any{"x": 1, "y": 2, "alive": true}}
	_ = p1.WriteJSON(csStateDup)
	assertNoMatchingMsgWithin(t, p2Ch, 140*time.Millisecond, func(msg wsMsg) bool {
		if msg.mt != websocket.TextMessage {
			return false
		}
		var m map[string]any
		if err := json.Unmarshal(msg.raw, &m); err != nil {
			return false
		}
		return m["t"] == "room_states"
	})

	csStateChanged := map[string]any{"t": "state", "roomId": "cs-1", "gameId": "cs16", "cts": 2033, "cs": map[string]any{"x": 3, "y": 2, "alive": true}}
	_ = p1.WriteJSON(csStateChanged)
	_ = waitJSONFromCh(t, p2Ch, 2*time.Second, func(m map[string]any) bool { return m["t"] == "room_states" })
}
