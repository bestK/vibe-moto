package auth

import (
	"encoding/json"
	"errors"
	"math"
	"os"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"
)

var (
	ErrInvalidFingerprint = errors.New("无效的浏览器指纹")
	fpPattern             = regexp.MustCompile(`^fp_[0-9a-f]{16,48}$`)
)

const (
	MaxGuestCoins = 5_000_000
)

// GuestProfile persists browser-fingerprint-associated gameplay state prior to account migration.
type GuestProfile struct {
	Fingerprint          string              `json:"fingerprint"`
	DisplayName          string              `json:"displayName,omitempty"`
	ColorIdx             int                 `json:"colorIdx"`
	AvatarIdx            int                 `json:"avatarIdx"`
	KOs                  int                 `json:"kos"`
	BlocksPlaced         int                 `json:"blocksPlaced"`
	BlocksBroken         int                 `json:"blocksBroken"`
	Coins                int                 `json:"coins"`
	Inventory            map[int]int         `json:"inventory"`
	BagCapacity          int                 `json:"bagCapacity"`
	SavedItems           []string            `json:"savedItems"`
	ShieldUntil          int64               `json:"shieldUntil"`
	TeleportCards        int                 `json:"teleportCards"`
	Garage               GarageData          `json:"garage"`
	LastBuildingClaimAt  int64               `json:"lastBuildingClaimAt"`
	Blueprints           []Blueprint         `json:"blueprints"`
	MapMarkers           []MapMarker         `json:"mapMarkers"`
	CustomAvatars        []SavedCustomAvatar `json:"customAvatars"`
	ActiveCustomAvatarID string              `json:"activeCustomAvatarId,omitempty"`
	CreatedAt            int64               `json:"createdAt"`
	UpdatedAt            int64               `json:"updatedAt"`
	MigratedToAccountID  string              `json:"migratedToAccountId,omitempty"`
	MigratedAt           int64               `json:"migratedAt,omitempty"`
}

// MigrationPreview summarizes migratable browser-fingerprint progress for a logged-in account.
type MigrationPreview struct {
	Fingerprint         string `json:"fingerprint"`
	HasData             bool   `json:"hasData"`
	AlreadyMigrated     bool   `json:"alreadyMigrated"`
	MigratedToAccountID string `json:"migratedToAccountId,omitempty"`
	MigratedAt          int64  `json:"migratedAt,omitempty"`
	GuestDisplayName    string `json:"guestDisplayName,omitempty"`
	GuestCoins          int    `json:"guestCoins"`
	ExtraCoins          int    `json:"extraCoins"`
	ExtraBlocks         int    `json:"extraBlocks"`
	GarageUpgrades      int    `json:"garageUpgrades"`
	NewWeapons          int    `json:"newWeapons"`
	Blueprints          int    `json:"blueprints"`
	MapMarkers          int    `json:"mapMarkers"`
	CustomAvatars       int    `json:"customAvatars"`
	ExtraTeleportCards  int    `json:"extraTeleportCards"`
	ExtraBagSlots       int    `json:"extraBagSlots"`
	ExtraKOs            int    `json:"extraKos"`
	OwnedWorldBlocks    int    `json:"ownedWorldBlocks"`
	OwnedNamedBuildings int    `json:"ownedNamedBuildings"`
}

// MigrationResult reports exact counts merged into the account.
type MigrationResult struct {
	Migrated            bool   `json:"migrated"`
	AlreadyMigrated     bool   `json:"alreadyMigrated"`
	Fingerprint         string `json:"fingerprint"`
	ExtraCoins          int    `json:"extraCoins"`
	ExtraBlocks         int    `json:"extraBlocks"`
	GarageUpgrades      int    `json:"garageUpgrades"`
	NewWeapons          int    `json:"newWeapons"`
	Blueprints          int    `json:"blueprints"`
	MapMarkers          int    `json:"mapMarkers"`
	CustomAvatars       int    `json:"customAvatars"`
	ExtraTeleportCards  int    `json:"extraTeleportCards"`
	ExtraBagSlots       int    `json:"extraBagSlots"`
	ExtraKOs            int    `json:"extraKos"`
	OwnedWorldBlocks    int    `json:"ownedWorldBlocks"`
	OwnedNamedBuildings int    `json:"ownedNamedBuildings"`
}

func SanitizeFingerprint(raw string) (string, error) {
	s := strings.ToLower(strings.TrimSpace(raw))
	if !fpPattern.MatchString(s) {
		return "", ErrInvalidFingerprint
	}
	return s, nil
}

func DefaultGuestProfile(fp string) GuestProfile {
	now := time.Now().Unix()
	return GuestProfile{
		Fingerprint:   fp,
		Coins:         InitialCoins,
		Inventory:     DefaultStarterInventory(),
		BagCapacity:   0,
		SavedItems:    []string{},
		ShieldUntil:   0,
		TeleportCards: InitialTeleportCards,
		Garage:        DefaultGarageData(),
		Blueprints:    []Blueprint{},
		MapMarkers:    []MapMarker{},
		CustomAvatars: []SavedCustomAvatar{},
		CreatedAt:     now,
		UpdatedAt:     now,
	}
}

func sanitizeGuestProfile(fp string, in GuestProfile) GuestProfile {
	out := DefaultGuestProfile(fp)
	out.CreatedAt = in.CreatedAt
	if out.CreatedAt <= 0 {
		out.CreatedAt = time.Now().Unix()
	}
	out.UpdatedAt = in.UpdatedAt
	if out.UpdatedAt <= 0 {
		out.UpdatedAt = time.Now().Unix()
	}
	out.MigratedToAccountID = in.MigratedToAccountID
	out.MigratedAt = in.MigratedAt

	dn := strings.TrimSpace(in.DisplayName)
	if utf8.RuneCountInString(dn) > 14 {
		dn = string([]rune(dn)[:14])
	}
	out.DisplayName = dn
	if in.ColorIdx >= 0 && in.ColorIdx < 32 {
		out.ColorIdx = in.ColorIdx
	}
	if in.AvatarIdx >= 0 && in.AvatarIdx < 32 {
		out.AvatarIdx = in.AvatarIdx
	}
	if in.KOs > 0 {
		out.KOs = min(in.KOs, 100_000)
	}
	if in.BlocksPlaced > 0 {
		out.BlocksPlaced = min(in.BlocksPlaced, 1_000_000)
	}
	if in.BlocksBroken > 0 {
		out.BlocksBroken = min(in.BlocksBroken, 1_000_000)
	}
	if in.Coins >= 0 {
		out.Coins = min(in.Coins, MaxGuestCoins)
	}

	if in.Inventory != nil {
		inv := make(map[int]int, 10)
		for bt := 1; bt <= 10; bt++ {
			v := in.Inventory[bt]
			if v < 0 {
				v = 0
			}
			capLim := MaterialCap(bt)
			if v > capLim {
				v = capLim
			}
			inv[bt] = v
		}
		out.Inventory = inv
	}

	if in.BagCapacity > 0 {
		out.BagCapacity = min(in.BagCapacity, MaxBagCapacity)
	}
	validItems := map[string]bool{
		"rpg": true, "airstrike": true, "sniper": true, "police": true,
		"turbo": true, "trap": true, "magnet": true, "banana": true,
	}
	if len(in.SavedItems) > 0 {
		saved := make([]string, 0, min(len(in.SavedItems), MaxBagCapacity))
		for _, it := range in.SavedItems {
			k := strings.ToLower(strings.TrimSpace(it))
			if validItems[k] && len(saved) < MaxBagCapacity {
				saved = append(saved, k)
			}
		}
		out.SavedItems = saved
	}
	if in.ShieldUntil > 0 {
		out.ShieldUntil = in.ShieldUntil
	}
	if in.TeleportCards >= 0 {
		out.TeleportCards = min(in.TeleportCards, MaxTeleportCards)
	}
	out.Garage = CloneGarageData(in.Garage)
	if in.LastBuildingClaimAt > 0 {
		out.LastBuildingClaimAt = in.LastBuildingClaimAt
	}

	if len(in.Blueprints) > 0 {
		bps := make([]Blueprint, 0, min(len(in.Blueprints), 30))
		for _, bp := range in.Blueprints {
			if len(bps) >= 30 || len(bp.Blocks) == 0 || len(bp.Blocks) > 500 {
				continue
			}
			name := strings.TrimSpace(bp.Name)
			if name == "" {
				continue
			}
			if utf8.RuneCountInString(name) > 28 {
				name = string([]rune(name)[:28])
			}
			blocks := make([]BlueprintBlock, 0, len(bp.Blocks))
			for _, blk := range bp.Blocks {
				if blk.B >= 1 && blk.B <= 10 {
					blocks = append(blocks, blk)
				}
			}
			if len(blocks) == 0 {
				continue
			}
			bp.Name = name
			bp.Blocks = blocks
			if bp.ID == "" {
				bp.ID = "gbp_" + randomID()[4:]
			}
			bps = append(bps, bp)
		}
		out.Blueprints = bps
	}

	if len(in.MapMarkers) > 0 {
		ms := make([]MapMarker, 0, min(len(in.MapMarkers), MaxMapMarkers))
		for _, m := range in.MapMarkers {
			if len(ms) >= MaxMapMarkers || math.IsNaN(m.WX) || math.IsNaN(m.WS) || math.IsInf(m.WX, 0) || math.IsInf(m.WS, 0) {
				continue
			}
			name := strings.TrimSpace(m.Name)
			if name == "" {
				name = "标记点"
			}
			if utf8.RuneCountInString(name) > 28 {
				name = string([]rune(name)[:28])
			}
			m.Name = name
			if m.ID == "" {
				m.ID = "gm_" + randomID()[4:]
			}
			if m.Color == "" {
				m.Color = "#ffbe3b"
			}
			ms = append(ms, m)
		}
		out.MapMarkers = ms
	}

	if len(in.CustomAvatars) > 0 {
		avs := make([]SavedCustomAvatar, 0, min(len(in.CustomAvatars), MaxCustomAvatars))
		for _, av := range in.CustomAvatars {
			if len(avs) >= MaxCustomAvatars {
				continue
			}
			if len(av.PortraitDataUrl) > MaxPortraitDataURLLen {
				continue
			}
			name := strings.TrimSpace(av.Name)
			if name == "" {
				name = "Custom Avatar"
			}
			if utf8.RuneCountInString(name) > 24 {
				name = string([]rune(name)[:24])
			}
			av.Name = name
			if av.ID == "" {
				av.ID = "gav_" + randomID()[4:]
			}
			avs = append(avs, av)
		}
		out.CustomAvatars = avs
		if in.ActiveCustomAvatarID != "" {
			for _, av := range avs {
				if av.ID == in.ActiveCustomAvatarID {
					out.ActiveCustomAvatarID = av.ID
					break
				}
			}
		}
	}

	return out
}

func cloneGuestProfile(g *GuestProfile) GuestProfile {
	if g == nil {
		return GuestProfile{}
	}
	cp := *g
	cp.Inventory = CloneInventory(g.Inventory)
	cp.Garage = CloneGarageData(g.Garage)
	cp.SavedItems = append([]string(nil), g.SavedItems...)
	cp.Blueprints = make([]Blueprint, len(g.Blueprints))
	for i, bp := range g.Blueprints {
		bp.Blocks = append([]BlueprintBlock(nil), bp.Blocks...)
		cp.Blueprints[i] = bp
	}
	cp.MapMarkers = append([]MapMarker(nil), g.MapMarkers...)
	cp.CustomAvatars = append([]SavedCustomAvatar(nil), g.CustomAvatars...)
	return cp
}

func guestHasProgress(g GuestProfile) bool {
	if g.Coins > InitialCoins || g.BagCapacity > 0 || len(g.SavedItems) > 0 || g.TeleportCards > InitialTeleportCards {
		return true
	}
	if g.KOs > 0 || g.BlocksPlaced > 0 || g.BlocksBroken > 0 {
		return true
	}
	if len(g.Blueprints) > 0 || len(g.MapMarkers) > 0 || len(g.CustomAvatars) > 0 {
		return true
	}
	if g.ShieldUntil > time.Now().Unix() {
		return true
	}
	starter := DefaultStarterInventory()
	for bt := 1; bt <= 10; bt++ {
		if g.Inventory[bt] > starter[bt] {
			return true
		}
	}
	for _, lv := range g.Garage.Mods {
		if lv > 0 {
			return true
		}
	}
	for _, w := range g.Garage.UnlockedWeapons {
		if w > 2 {
			return true
		}
	}
	return false
}

// mergeGuestSources combines server-stored fingerprint profile with an optional client local snapshot
// so offline guest progress is preserved alongside cloud fingerprint state.
func mergeGuestSources(serverP *GuestProfile, clientP *GuestProfile, fp string) GuestProfile {
	if serverP == nil && clientP == nil {
		return DefaultGuestProfile(fp)
	}
	if serverP == nil {
		return sanitizeGuestProfile(fp, *clientP)
	}
	base := cloneGuestProfile(serverP)
	if clientP == nil {
		return base
	}
	cl := sanitizeGuestProfile(fp, *clientP)
	if cl.Coins > base.Coins {
		base.Coins = cl.Coins
	}
	for bt := 1; bt <= 10; bt++ {
		if cl.Inventory[bt] > base.Inventory[bt] {
			base.Inventory[bt] = cl.Inventory[bt]
		}
	}
	if cl.BagCapacity > base.BagCapacity {
		base.BagCapacity = cl.BagCapacity
	}
	if len(cl.SavedItems) > len(base.SavedItems) {
		base.SavedItems = append([]string(nil), cl.SavedItems...)
	}
	if cl.ShieldUntil > base.ShieldUntil {
		base.ShieldUntil = cl.ShieldUntil
	}
	if cl.TeleportCards > base.TeleportCards {
		base.TeleportCards = cl.TeleportCards
	}
	if cl.KOs > base.KOs {
		base.KOs = cl.KOs
	}
	if cl.BlocksPlaced > base.BlocksPlaced {
		base.BlocksPlaced = cl.BlocksPlaced
	}
	if cl.BlocksBroken > base.BlocksBroken {
		base.BlocksBroken = cl.BlocksBroken
	}
	for k, lv := range cl.Garage.Mods {
		if lv > base.Garage.Mods[k] {
			base.Garage.Mods[k] = lv
		}
	}
	wSet := map[int]bool{}
	for _, w := range base.Garage.UnlockedWeapons {
		wSet[w] = true
	}
	for _, w := range cl.Garage.UnlockedWeapons {
		wSet[w] = true
	}
	base.Garage.UnlockedWeapons = base.Garage.UnlockedWeapons[:0]
	for w := 0; w <= 10; w++ {
		if wSet[w] {
			base.Garage.UnlockedWeapons = append(base.Garage.UnlockedWeapons, w)
		}
	}
	// Union blueprints by ID/name
	bpSeen := map[string]bool{}
	for _, bp := range base.Blueprints {
		bpSeen[bp.ID] = true
		bpSeen["n:"+strings.ToLower(bp.Name)] = true
	}
	for _, bp := range cl.Blueprints {
		if len(base.Blueprints) >= 30 {
			break
		}
		if bpSeen[bp.ID] || bpSeen["n:"+strings.ToLower(bp.Name)] {
			continue
		}
		base.Blueprints = append(base.Blueprints, bp)
		bpSeen[bp.ID] = true
		bpSeen["n:"+strings.ToLower(bp.Name)] = true
	}
	// Union map markers
	mSeen := map[string]bool{}
	for _, m := range base.MapMarkers {
		mSeen[m.ID] = true
	}
	for _, m := range cl.MapMarkers {
		if len(base.MapMarkers) >= MaxMapMarkers {
			break
		}
		if mSeen[m.ID] {
			continue
		}
		base.MapMarkers = append(base.MapMarkers, m)
		mSeen[m.ID] = true
	}
	// Union custom avatars
	avSeen := map[string]bool{}
	for _, av := range base.CustomAvatars {
		avSeen[av.ID] = true
	}
	for _, av := range cl.CustomAvatars {
		if len(base.CustomAvatars) >= MaxCustomAvatars {
			break
		}
		if avSeen[av.ID] {
			continue
		}
		base.CustomAvatars = append(base.CustomAvatars, av)
		avSeen[av.ID] = true
	}
	if base.ActiveCustomAvatarID == "" && cl.ActiveCustomAvatarID != "" {
		base.ActiveCustomAvatarID = cl.ActiveCustomAvatarID
	}
	if base.DisplayName == "" && cl.DisplayName != "" {
		base.DisplayName = cl.DisplayName
	}
	return base
}

func (s *Store) loadGuests() error {
	raw, err := os.ReadFile(s.guestPath)
	if err != nil {
		return err
	}
	var list []*GuestProfile
	if err := json.Unmarshal(raw, &list); err != nil {
		return err
	}
	for _, g := range list {
		if g == nil {
			continue
		}
		fp, err := SanitizeFingerprint(g.Fingerprint)
		if err != nil {
			continue
		}
		clean := sanitizeGuestProfile(fp, *g)
		s.guests[fp] = &clean
	}
	return nil
}

func (s *Store) saveGuestsLocked() error {
	list := make([]*GuestProfile, 0, len(s.guests))
	for _, g := range s.guests {
		list = append(list, g)
	}
	raw, err := json.MarshalIndent(list, "", "  ")
	if err != nil {
		return err
	}
	tmp := s.guestPath + ".tmp"
	if err := os.WriteFile(tmp, raw, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, s.guestPath)
}

func (s *Store) GetGuestProfile(rawFP string) (GuestProfile, bool, error) {
	fp, err := SanitizeFingerprint(rawFP)
	if err != nil {
		return GuestProfile{}, false, err
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	g, ok := s.guests[fp]
	if !ok {
		return DefaultGuestProfile(fp), false, nil
	}
	return cloneGuestProfile(g), true, nil
}

func (s *Store) SaveGuestProfile(rawFP string, input GuestProfile) (GuestProfile, error) {
	fp, err := SanitizeFingerprint(rawFP)
	if err != nil {
		return GuestProfile{}, err
	}
	now := time.Now().Unix()
	s.mu.Lock()
	defer s.mu.Unlock()

	existing := s.guests[fp]
	clean := sanitizeGuestProfile(fp, input)
	if existing != nil {
		clean.CreatedAt = existing.CreatedAt
		clean.MigratedToAccountID = existing.MigratedToAccountID
		clean.MigratedAt = existing.MigratedAt
		// Keep UpdatedAt strictly advancing only when guest actually has new progress beyond defaults
		if guestHasProgress(clean) {
			clean.UpdatedAt = now
		} else {
			clean.UpdatedAt = existing.UpdatedAt
		}
	} else {
		clean.CreatedAt = now
		clean.UpdatedAt = now
	}
	s.guests[fp] = &clean
	if err := s.saveGuestsLocked(); err != nil {
		return GuestProfile{}, err
	}
	return cloneGuestProfile(&clean), nil
}

func computeMigrationDelta(acc *Account, src GuestProfile, ownedBlocks, ownedBuildings int) MigrationPreview {
	starter := DefaultStarterInventory()
	prev := MigrationPreview{
		Fingerprint:         src.Fingerprint,
		GuestDisplayName:    src.DisplayName,
		GuestCoins:          src.Coins,
		ExtraCoins:          max(0, src.Coins-InitialCoins),
		ExtraTeleportCards:  max(0, src.TeleportCards-InitialTeleportCards),
		ExtraBagSlots:       max(0, src.BagCapacity-acc.BagCapacity),
		ExtraKOs:            max(0, src.KOs),
		OwnedWorldBlocks:    ownedBlocks,
		OwnedNamedBuildings: ownedBuildings,
	}

	for bt := 1; bt <= 10; bt++ {
		extra := max(0, src.Inventory[bt]-starter[bt])
		room := max(0, MaterialCap(bt)-acc.Inventory[bt])
		prev.ExtraBlocks += min(extra, room)
	}

	for k, lv := range src.Garage.Mods {
		if lv > acc.Garage.Mods[k] {
			prev.GarageUpgrades += lv - acc.Garage.Mods[k]
		}
	}

	accWeapons := map[int]bool{}
	for _, w := range acc.Garage.UnlockedWeapons {
		accWeapons[w] = true
	}
	for _, w := range src.Garage.UnlockedWeapons {
		if w > 2 && !accWeapons[w] {
			prev.NewWeapons++
		}
	}

	accBPs := map[string]bool{}
	for _, bp := range acc.Blueprints {
		accBPs[bp.ID] = true
		accBPs["n:"+strings.ToLower(bp.Name)] = true
	}
	for _, bp := range src.Blueprints {
		if !accBPs[bp.ID] && !accBPs["n:"+strings.ToLower(bp.Name)] {
			prev.Blueprints++
		}
	}

	accMarkers := map[string]bool{}
	for _, m := range acc.MapMarkers {
		accMarkers[m.ID] = true
	}
	for _, m := range src.MapMarkers {
		if !accMarkers[m.ID] {
			prev.MapMarkers++
		}
	}

	accAvatars := map[string]bool{}
	for _, av := range acc.CustomAvatars {
		accAvatars[av.ID] = true
		accAvatars["n:"+strings.ToLower(av.Name)] = true
	}
	for _, av := range src.CustomAvatars {
		if !accAvatars[av.ID] && !accAvatars["n:"+strings.ToLower(av.Name)] {
			prev.CustomAvatars++
		}
	}

	hasShield := src.ShieldUntil > acc.ShieldUntil && src.ShieldUntil > time.Now().Unix()
	hasSavedItems := len(src.SavedItems) > 0 && len(acc.SavedItems) < max(acc.BagCapacity, src.BagCapacity)

	prev.HasData = prev.ExtraCoins > 0 ||
		prev.ExtraBlocks > 0 ||
		prev.GarageUpgrades > 0 ||
		prev.NewWeapons > 0 ||
		prev.Blueprints > 0 ||
		prev.MapMarkers > 0 ||
		prev.CustomAvatars > 0 ||
		prev.ExtraTeleportCards > 0 ||
		prev.ExtraBagSlots > 0 ||
		prev.ExtraKOs > 0 ||
		prev.OwnedWorldBlocks > 0 ||
		prev.OwnedNamedBuildings > 0 ||
		hasShield ||
		hasSavedItems

	return prev
}

func (s *Store) PreviewGuestMigration(
	accountID, rawFP string,
	clientSnapshot *GuestProfile,
	ownedBlocks, ownedBuildings int,
) (MigrationPreview, error) {
	fp, err := SanitizeFingerprint(rawFP)
	if err != nil {
		return MigrationPreview{}, err
	}
	s.mu.RLock()
	defer s.mu.RUnlock()

	acc, ok := s.byID[accountID]
	if !ok {
		return MigrationPreview{}, ErrAccountNotFound
	}
	serverGuest := s.guests[fp]

	// Guard against repeating migration of an already-migrated fingerprint unless new progress accumulated
	alreadyMigrated := serverGuest != nil && serverGuest.MigratedAt > 0 && serverGuest.UpdatedAt <= serverGuest.MigratedAt
	var src GuestProfile
	if alreadyMigrated && clientSnapshot != nil && !guestHasProgress(sanitizeGuestProfile(fp, *clientSnapshot)) {
		src = DefaultGuestProfile(fp)
	} else {
		src = mergeGuestSources(serverGuest, clientSnapshot, fp)
	}

	prev := computeMigrationDelta(acc, src, ownedBlocks, ownedBuildings)
	if serverGuest != nil {
		prev.MigratedToAccountID = serverGuest.MigratedToAccountID
		prev.MigratedAt = serverGuest.MigratedAt
		if alreadyMigrated && !prev.HasData {
			prev.AlreadyMigrated = true
		}
	}
	return prev, nil
}

func (s *Store) MigrateGuestToAccount(
	accountID, rawFP string,
	clientSnapshot *GuestProfile,
	transferAssets func(fp, accID, displayName string) (blocks int, blds int),
) (MigrationResult, PublicAccount, error) {
	fp, err := SanitizeFingerprint(rawFP)
	if err != nil {
		return MigrationResult{}, PublicAccount{}, err
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	acc, ok := s.byID[accountID]
	if !ok {
		return MigrationResult{}, PublicAccount{}, ErrAccountNotFound
	}
	ensureAccountDefaults(acc)

	serverGuest := s.guests[fp]
	alreadyMigrated := serverGuest != nil && serverGuest.MigratedAt > 0 && serverGuest.UpdatedAt <= serverGuest.MigratedAt

	src := mergeGuestSources(serverGuest, clientSnapshot, fp)
	if alreadyMigrated && !guestHasProgress(src) {
		return MigrationResult{
			Migrated:        false,
			AlreadyMigrated: true,
			Fingerprint:     fp,
		}, acc.Public(), nil
	}

	transferredBlocks, transferredBlds := 0, 0
	if transferAssets != nil {
		transferredBlocks, transferredBlds = transferAssets(fp, acc.ID, acc.DisplayName)
	}

	delta := computeMigrationDelta(acc, src, transferredBlocks, transferredBlds)
	if !delta.HasData {
		return MigrationResult{
			Migrated:        false,
			AlreadyMigrated: alreadyMigrated,
			Fingerprint:     fp,
		}, acc.Public(), nil
	}

	// 1. Coins (net earned above initial starter 500)
	if delta.ExtraCoins > 0 {
		acc.Coins += delta.ExtraCoins
	}

	// 2. Inventory materials (net above starter, capped to material cap)
	starter := DefaultStarterInventory()
	for bt := 1; bt <= 10; bt++ {
		extra := max(0, src.Inventory[bt]-starter[bt])
		if extra > 0 {
			capLim := MaterialCap(bt)
			nextVal := acc.Inventory[bt] + extra
			if nextVal > capLim {
				nextVal = capLim
			}
			acc.Inventory[bt] = nextVal
		}
	}

	// 3. Bag capacity & saved items
	if src.BagCapacity > acc.BagCapacity {
		acc.BagCapacity = min(src.BagCapacity, MaxBagCapacity)
	}
	if len(src.SavedItems) > 0 && acc.BagCapacity > 0 {
		for _, it := range src.SavedItems {
			if len(acc.SavedItems) >= acc.BagCapacity {
				break
			}
			acc.SavedItems = append(acc.SavedItems, it)
		}
	}

	// 4. Shield & teleport cards
	if src.ShieldUntil > acc.ShieldUntil {
		acc.ShieldUntil = src.ShieldUntil
	}
	if delta.ExtraTeleportCards > 0 {
		acc.TeleportCards = min(MaxTeleportCards, acc.TeleportCards+delta.ExtraTeleportCards)
	}

	// 5. Garage upgrades (take max level per mod) & unlocked weapons (union)
	for k, lv := range src.Garage.Mods {
		if lv > acc.Garage.Mods[k] {
			acc.Garage.Mods[k] = min(3, lv)
		}
	}
	acc.Garage = CloneGarageData(acc.Garage)
	wSet := map[int]bool{0: true, 1: true, 2: true}
	for _, w := range acc.Garage.UnlockedWeapons {
		wSet[w] = true
	}
	for _, w := range src.Garage.UnlockedWeapons {
		if w >= 0 && w <= 10 {
			wSet[w] = true
		}
	}
	acc.Garage.Version = GarageSchemaVersion
	acc.Garage.UnlockedWeapons = acc.Garage.UnlockedWeapons[:0]
	for w := 0; w <= 10; w++ {
		if wSet[w] {
			acc.Garage.UnlockedWeapons = append(acc.Garage.UnlockedWeapons, w)
		}
	}

	// 6. Blueprints (dedup by ID/name, max 30)
	accBPs := map[string]bool{}
	for _, bp := range acc.Blueprints {
		accBPs[bp.ID] = true
		accBPs["n:"+strings.ToLower(bp.Name)] = true
	}
	mergedBPs := 0
	for _, bp := range src.Blueprints {
		if len(acc.Blueprints) >= 30 {
			break
		}
		if accBPs[bp.ID] || accBPs["n:"+strings.ToLower(bp.Name)] {
			continue
		}
		acc.Blueprints = append(acc.Blueprints, bp)
		accBPs[bp.ID] = true
		accBPs["n:"+strings.ToLower(bp.Name)] = true
		mergedBPs++
	}

	// 7. Map markers (dedup by ID, max 30)
	accMarkers := map[string]bool{}
	for _, m := range acc.MapMarkers {
		accMarkers[m.ID] = true
	}
	mergedMarkers := 0
	for _, m := range src.MapMarkers {
		if len(acc.MapMarkers) >= MaxMapMarkers {
			break
		}
		if accMarkers[m.ID] {
			continue
		}
		acc.MapMarkers = append(acc.MapMarkers, m)
		accMarkers[m.ID] = true
		mergedMarkers++
	}

	// 8. Custom avatars (dedup by ID/name, max 16)
	accAvatars := map[string]bool{}
	for _, av := range acc.CustomAvatars {
		accAvatars[av.ID] = true
		accAvatars["n:"+strings.ToLower(av.Name)] = true
	}
	mergedAvatars := 0
	for _, av := range src.CustomAvatars {
		if len(acc.CustomAvatars) >= MaxCustomAvatars {
			break
		}
		if accAvatars[av.ID] || accAvatars["n:"+strings.ToLower(av.Name)] {
			continue
		}
		acc.CustomAvatars = append(acc.CustomAvatars, av)
		accAvatars[av.ID] = true
		accAvatars["n:"+strings.ToLower(av.Name)] = true
		mergedAvatars++
	}
	if acc.ActiveCustomAvatarID == "" && src.ActiveCustomAvatarID != "" {
		for _, av := range acc.CustomAvatars {
			if av.ID == src.ActiveCustomAvatarID {
				acc.ActiveCustomAvatarID = av.ID
				break
			}
		}
	}

	// 9. Lifetime stats
	acc.KOs += max(0, src.KOs)
	acc.BlocksPlaced += max(0, src.BlocksPlaced) + transferredBlocks
	acc.BlocksBroken += max(0, src.BlocksBroken)

	// Mark guest fingerprint as cleanly migrated & reset its migratable balance to prevent double-claim
	now := time.Now().Unix()
	resetGuest := DefaultGuestProfile(fp)
	if serverGuest != nil && serverGuest.CreatedAt > 0 {
		resetGuest.CreatedAt = serverGuest.CreatedAt
	}
	resetGuest.DisplayName = acc.DisplayName
	resetGuest.ColorIdx = acc.ColorIdx
	resetGuest.AvatarIdx = acc.AvatarIdx
	resetGuest.MigratedToAccountID = acc.ID
	resetGuest.MigratedAt = now
	resetGuest.UpdatedAt = now
	s.guests[fp] = &resetGuest

	if err := s.saveLocked(); err != nil {
		return MigrationResult{}, PublicAccount{}, err
	}
	_ = s.saveGuestsLocked()

	res := MigrationResult{
		Migrated:            true,
		AlreadyMigrated:     false,
		Fingerprint:         fp,
		ExtraCoins:          delta.ExtraCoins,
		ExtraBlocks:         delta.ExtraBlocks,
		GarageUpgrades:      delta.GarageUpgrades,
		NewWeapons:          delta.NewWeapons,
		Blueprints:          mergedBPs,
		MapMarkers:          mergedMarkers,
		CustomAvatars:       mergedAvatars,
		ExtraTeleportCards:  delta.ExtraTeleportCards,
		ExtraBagSlots:       delta.ExtraBagSlots,
		ExtraKOs:            delta.ExtraKOs,
		OwnedWorldBlocks:    transferredBlocks,
		OwnedNamedBuildings: transferredBlds,
	}
	return res, acc.Public(), nil
}
