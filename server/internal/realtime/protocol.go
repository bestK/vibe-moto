package realtime

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"hash/fnv"
	"net/http"
	"regexp"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/gorilla/websocket"
)

const (
	// Wire opcodes for World binary state frames (Little-Endian).
	OpClientRiderState byte = 0x01
	OpServerStateBatch byte = 0x02

	// Compact rider state packet payload size (excluding 1-byte opcode).
	RiderStateBytes = 34

	// Outbound reliable channel capacity per client.
	ReliableSendBuffer = 256

	// Limits & timing constants.
	MaxWSReadLimit       = 96 * 1024 // accommodates 48KB base64 avatar + JSON envelope
	MaxCustomAvatarBytes = 48 * 1024
	MaxCustomSkinBytes   = 8 * 1024
	MaxEventPayloadBytes = 16 * 1024
	MaxClientIDLen       = 64
	WriteWait            = 10 * time.Second
	ReadPongWait         = 45 * time.Second
	PingPeriod           = 20 * time.Second
	RoomTickInterval     = 25 * time.Millisecond // 40Hz low-jitter authoritative broadcast tick
	LobbyThrottleWindow  = 250 * time.Millisecond
	ArcadeSeedWindowMs   = 600_000 // 10-minute deterministic seed window
)

var wsUpgrader = websocket.Upgrader{
	ReadBufferSize:  8192,
	WriteBufferSize: 8192,
	CheckOrigin:     func(r *http.Request) bool { return true },
}

var (
	reRoomInvalid = regexp.MustCompile(`[^a-z0-9_-]+`)
	reMultiUnder  = regexp.MustCompile(`_{2,}`)
	reTrimEdge    = regexp.MustCompile(`^[-_]+|[-_]+$`)
	reCollapseWS  = regexp.MustCompile(`\s+`)
	reNonAlphaNum = regexp.MustCompile(`[^a-zA-Z0-9]+`)
)

// SanitizeRoomSlug mirrors the frontend sanitizeRoom() rules strictly.
func SanitizeRoomSlug(raw string) string {
	s := strings.ToLower(strings.TrimSpace(raw))
	if s == "" {
		return ""
	}
	s = reRoomInvalid.ReplaceAllString(s, "-")
	s = reMultiUnder.ReplaceAllString(s, "_")
	s = reTrimEdge.ReplaceAllString(s, "")
	if len(s) > 20 {
		s = s[:20]
	}
	s = strings.TrimRight(s, "-_")
	if s == "" || s == "meta" {
		return ""
	}
	return s
}

func sanitizeDisplayName(raw, fallback string, maxRunes int) string {
	cleaned := reCollapseWS.ReplaceAllString(strings.TrimSpace(raw), " ")
	if cleaned == "" {
		return fallback
	}
	return truncateRunes(cleaned, maxRunes)
}

func sanitizeRoomTitle(raw, fallback string) string {
	cleaned := reCollapseWS.ReplaceAllString(strings.TrimSpace(raw), " ")
	if cleaned == "" {
		return fallback
	}
	return truncateRunes(cleaned, 24)
}

func sanitizeClientID(raw, prefix string) string {
	s := strings.TrimSpace(raw)
	if len(s) > MaxClientIDLen {
		s = s[:MaxClientIDLen]
	}
	// Strip control characters
	var b strings.Builder
	b.Grow(len(s))
	for i := 0; i < len(s); i++ {
		c := s[i]
		if c >= 0x21 && c <= 0x7e {
			b.WriteByte(c)
		}
	}
	out := b.String()
	if out != "" {
		return out
	}
	var rnd [6]byte
	_, _ = rand.Read(rnd[:])
	return prefix + "_" + hex.EncodeToString(rnd[:])
}

func fallbackRiderName(cid string) string {
	clean := strings.ToUpper(reNonAlphaNum.ReplaceAllString(cid, ""))
	if len(clean) > 4 {
		clean = clean[len(clean)-4:]
	}
	if clean == "" {
		clean = "0000"
	}
	return "RIDER_" + clean
}

func fallbackPlayerName(cid string) string {
	clean := strings.ToUpper(reNonAlphaNum.ReplaceAllString(cid, ""))
	if len(clean) > 4 {
		clean = clean[len(clean)-4:]
	}
	if clean == "" {
		clean = "0000"
	}
	return "PLAYER_" + clean
}

func truncateRunes(s string, maxRunes int) string {
	if maxRunes <= 0 || utf8.RuneCountInString(s) <= maxRunes {
		return s
	}
	var b strings.Builder
	count := 0
	for _, r := range s {
		if count >= maxRunes {
			break
		}
		b.WriteRune(r)
		count++
	}
	return b.String()
}

func hashRoomPassword(slug, pwd string) string {
	sum := sha256.Sum256([]byte("vmoto:rt:v1:pwd:" + slug + ":" + pwd))
	return hex.EncodeToString(sum[:])
}

func fnv1a32(s string) uint32 {
	h := fnv.New32a()
	_, _ = h.Write([]byte(s))
	return h.Sum32()
}

func shardIndex(key string, shardCount int) int {
	return int(fnv1a32(key) % uint32(shardCount))
}

func nowMs() int64 {
	return time.Now().UnixMilli()
}

func isValidWorldEventKind(kind string) bool {
	switch kind {
	case "hit", "item", "skill", "relic", "vox", "weather":
		return true
	default:
		return false
	}
}

// outFrame represents a single outbound WebSocket frame.
type outFrame struct {
	msgType int
	data    []byte
}

// connTransport provides lock-free backpressure-coalescing WebSocket writes:
// - reliableCh (cap 256): control & gameplay events, prioritized over snapshots and never dropped for snapshots.
// - latestBinCh (cap 1): coalescing binary state batch slot (new batch supersedes unsent old batch).
// - latestStateJSONCh (cap 1): coalescing JSON state snapshot slot (e.g. Arcade room_states).
type connTransport struct {
	conn              *websocket.Conn
	reliableCh        chan outFrame
	latestBinCh       chan []byte
	latestStateJSONCh chan []byte
	doneCh            chan struct{}
	closeOnce         sync.Once
}

func newConnTransport(conn *websocket.Conn) *connTransport {
	return &connTransport{
		conn:              conn,
		reliableCh:        make(chan outFrame, ReliableSendBuffer),
		latestBinCh:       make(chan []byte, 1),
		latestStateJSONCh: make(chan []byte, 1),
		doneCh:            make(chan struct{}),
	}
}

func (t *connTransport) Close() {
	t.closeOnce.Do(func() {
		close(t.doneCh)
		_ = t.conn.Close()
	})
}

func (t *connTransport) Done() <-chan struct{} {
	return t.doneCh
}

// SendReliableJSON marshals v and queues it on the high-priority reliable channel.
func (t *connTransport) SendReliableJSON(v any) bool {
	raw, err := json.Marshal(v)
	if err != nil {
		return false
	}
	return t.SendReliableRaw(raw)
}

// SendReliableRaw queues a pre-marshaled JSON text frame on the reliable channel.
func (t *connTransport) SendReliableRaw(raw []byte) bool {
	select {
	case <-t.doneCh:
		return false
	default:
	}
	select {
	case t.reliableCh <- outFrame{msgType: websocket.TextMessage, data: raw}:
		return true
	case <-t.doneCh:
		return false
	default:
		// Reliable queue completely full (dead/stalled slow consumer): disconnect cleanly
		// rather than blocking room actors or silently corrupting event order.
		t.Close()
		return false
	}
}

// SendCoalescedBinary queues a binary state batch, dropping any older unsent binary snapshot.
func (t *connTransport) SendCoalescedBinary(buf []byte) {
	select {
	case <-t.doneCh:
		return
	default:
	}
	select {
	case <-t.latestBinCh:
	default:
	}
	select {
	case t.latestBinCh <- buf:
	default:
	}
}

// SendCoalescedStateJSON queues a JSON state snapshot, dropping any older unsent snapshot.
func (t *connTransport) SendCoalescedStateJSON(raw []byte) {
	select {
	case <-t.doneCh:
		return
	default:
	}
	select {
	case <-t.latestStateJSONCh:
	default:
	}
	select {
	case t.latestStateJSONCh <- raw:
	default:
	}
}

func (t *connTransport) writePump() {
	ticker := time.NewTicker(PingPeriod)
	defer func() {
		ticker.Stop()
		t.Close()
	}()

	writeMsg := func(msgType int, payload []byte) bool {
		_ = t.conn.SetWriteDeadline(time.Now().Add(WriteWait))
		if err := t.conn.WriteMessage(msgType, payload); err != nil {
			return false
		}
		return true
	}

	for {
		// Always drain pending reliable control/event messages first.
		select {
		case <-t.doneCh:
			_ = t.conn.SetWriteDeadline(time.Now().Add(time.Second))
			_ = t.conn.WriteMessage(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.CloseNormalClosure, ""))
			return
		case msg := <-t.reliableCh:
			if !writeMsg(msg.msgType, msg.data) {
				return
			}
			continue
		default:
		}

		select {
		case <-t.doneCh:
			_ = t.conn.SetWriteDeadline(time.Now().Add(time.Second))
			_ = t.conn.WriteMessage(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.CloseNormalClosure, ""))
			return
		case msg := <-t.reliableCh:
			if !writeMsg(msg.msgType, msg.data) {
				return
			}
		case bin := <-t.latestBinCh:
			if !writeMsg(websocket.BinaryMessage, bin) {
				return
			}
		case stateJSON := <-t.latestStateJSONCh:
			if !writeMsg(websocket.TextMessage, stateJSON) {
				return
			}
		case <-ticker.C:
			if !writeMsg(websocket.PingMessage, nil) {
				return
			}
		}
	}
}
