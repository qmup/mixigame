/**
 * memory_solver.js - Persistent Memory Tracker, Custom-Icon Learner & Optimal Move Advisor for Lật Thẻ
 * Tracks every card seen across live capture frames (even after mismatch cards flip back face-down),
 * automatically detects new rounds or board size changes, resolves noisy animation frames,
 * and computes the optimal next click (instant active-card twin, ready known pairs, or unseen probe).
 * Works in Browser and Node.js. Zero external dependencies.
 */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./memory_vision.js'));
  } else {
    root.MemorySolver = factory(root.MemoryVision);
  }
})(typeof self !== 'undefined' ? self : this, function (MemoryVision) {
  'use strict';

  const CUSTOM_COLORS = [
    '#38bdf8', '#f472b6', '#a3e635', '#fb923c',
    '#c084fc', '#2dd4bf', '#facc15', '#f87171'
  ];

  function getIconMeta(iconId, customIcons) {
    if (!iconId) return null;
    if (MemoryVision && MemoryVision.ICONS && MemoryVision.ICONS[iconId]) {
      return MemoryVision.ICONS[iconId];
    }
    if (customIcons) {
      const found = customIcons.find((c) => c.id === iconId);
      if (found) return found;
    }
    return { id: iconId, name: iconId, emoji: '🃏', color: '#38bdf8' };
  }

  function formatCoord(r, c) {
    return `H${r + 1}-C${c + 1}`;
  }

  class MemoryTracker {
    constructor(rows = 5, cols = 8) {
      this.reset(rows, cols);
    }

    reset(rows, cols) {
      this.rows = rows || this.rows || 5;
      this.cols = cols || this.cols || 8;
      this.framesProcessed = 0;
      this.customIcons = [];
      this.lastResetReason = null;
      this.cells = Array.from({ length: this.rows }, (_, r) =>
        Array.from({ length: this.cols }, (_, c) => ({
          r,
          c,
          iconId: null,
          confidence: 0,
          liveState: 'back',
          matched: false,
          seenCount: 0,
          lastSeenAt: 0,
          manual: false,
          thumb: null
        }))
      );
    }

    getMeta(iconId) {
      return getIconMeta(iconId, this.customIcons);
    }

    /**
     * Match or register an unrecognized custom icon using its 10x10x4 soft descriptor.
     */
    resolveCustomIcon(feat) {
      if (!feat || !MemoryVision) return null;
      let best = null;
      let bestDist = 9.9;
      for (const ci of this.customIcons) {
        const d = MemoryVision.softDist(feat, ci.feat);
        if (d < bestDist) {
          bestDist = d;
          best = ci;
        }
      }
      if (best && bestDist <= 0.27) {
        return { iconId: best.id, confidence: Math.max(0.45, 1 - bestDist / 0.4) };
      }
      const idx = this.customIcons.length + 1;
      const id = `custom_${idx}`;
      const meta = {
        id,
        name: `Biểu tượng #${idx}`,
        emoji: `#${idx}`,
        color: CUSTOM_COLORS[(idx - 1) % CUSTOM_COLORS.length],
        feat: new Float32Array(feat),
        isCustom: true
      };
      this.customIcons.push(meta);
      return { iconId: id, confidence: 0.7 };
    }

    /**
     * Manually set/clear a cell (from interactive board editor).
     */
    setCellManual(r, c, iconId, matched = false) {
      if (r < 0 || r >= this.rows || c < 0 || c >= this.cols) return;
      const cell = this.cells[r][c];
      cell.iconId = iconId || null;
      cell.matched = Boolean(matched && iconId);
      cell.liveState = cell.matched ? 'matched' : 'back';
      cell.confidence = iconId ? 1.0 : 0;
      cell.manual = Boolean(iconId);
      if (!iconId) {
        cell.seenCount = 0;
        cell.thumb = null;
      }
    }

    /**
     * Ingest a new analyzed frame from MemoryVision.analyzeMemoryImage().
     * @param {Object} det - result from MemoryVision.analyzeMemoryImage
     * @param {Object} options - { autoReset?: boolean, now?: number, onThumbNeeded?: (r,c,rect)=>any }
     */
    updateFromDetection(det, options = {}) {
      if (!det || !det.ok) return { ok: false, resetTriggered: false };
      const autoReset = options.autoReset !== false;
      const now = options.now || Date.now();
      let resetTriggered = false;
      let resetReason = null;

      // 1. Check for board dimension change (e.g. 4x4 -> 8x5)
      if (det.rows !== this.rows || det.cols !== this.cols) {
        this.reset(det.rows, det.cols);
        resetTriggered = true;
        resetReason = `Đổi kích thước bàn sang ${det.cols}×${det.rows}`;
      } else if (autoReset && this.framesProcessed > 0) {
        // 2. Check if previously matched cards turned back face-down -> New round started!
        let prevMatched = 0;
        let prevMatchedNowBack = 0;
        for (let r = 0; r < this.rows; r++) {
          for (let c = 0; c < this.cols; c++) {
            if (this.cells[r][c].matched) {
              prevMatched++;
              if (det.cells[r][c].state === 'back') prevMatchedNowBack++;
            }
          }
        }
        if (prevMatched >= 2 && prevMatchedNowBack >= 2) {
          this.reset(det.rows, det.cols);
          resetTriggered = true;
          resetReason = 'Phát hiện ván mới (thẻ đã ghép úp lại)';
        }
      }

      this.lastResetReason = resetReason;
      this.framesProcessed++;

      let newlyLearned = 0;
      let newlyMatched = 0;

      // 3. Merge cell observations
      for (let r = 0; r < this.rows; r++) {
        for (let c = 0; c < this.cols; c++) {
          const obs = det.cells[r][c];
          const mem = this.cells[r][c];
          mem.liveState = obs.state;

          // Ignore mid-flip / blank transition frames so we never corrupt memory!
          if (obs.state === 'transition') continue;

          if (obs.state === 'back') {
            // Card is currently face-down: KEEP mem.iconId & mem.thumb intact!
            continue;
          }

          // Card is face-up ('flipped', 'mismatch', or 'matched')!
          let iconId = obs.iconId;
          let conf = obs.confidence || 0;

          if (!iconId && obs.feat) {
            const custom = this.resolveCustomIcon(obs.feat);
            if (custom) {
              iconId = custom.iconId;
              conf = custom.confidence;
            }
          }

          if (obs.state === 'matched') {
            if (!mem.matched) newlyMatched++;
            mem.matched = true;
          }

          if (iconId) {
            const wasUnknown = !mem.iconId;
            // Accept new reading if:
            // - cell had no memory yet, OR
            // - same icon (boost seenCount & confidence), OR
            // - not manually locked AND (higher confidence OR card is now matched/settled)
            if (wasUnknown) {
              mem.iconId = iconId;
              mem.confidence = conf;
              mem.seenCount = 1;
              mem.lastSeenAt = now;
              mem.manual = false;
              newlyLearned++;
              if (typeof options.captureThumb === 'function') {
                mem.thumb = options.captureThumb(r, c, obs.rect);
              }
            } else if (mem.iconId === iconId) {
              mem.seenCount++;
              mem.lastSeenAt = now;
              if (conf > mem.confidence) {
                mem.confidence = conf;
                if (typeof options.captureThumb === 'function') {
                  mem.thumb = options.captureThumb(r, c, obs.rect);
                }
              }
            } else if (!mem.manual && (conf > mem.confidence + 0.08 || (obs.state === 'matched' && conf >= 0.45))) {
              mem.iconId = iconId;
              mem.confidence = conf;
              mem.seenCount = 1;
              mem.lastSeenAt = now;
              if (typeof options.captureThumb === 'function') {
                mem.thumb = options.captureThumb(r, c, obs.rect);
              }
            }
          }
        }
      }

      // 4. Pair sanity guard: an icon cannot exist on >2 cells on a standard pair board.
      // If 2 cells are already matched with iconId X, any stale 3rd unmatched cell with X was a noisy read.
      this._pruneImpossibleDuplicates();

      return {
        ok: true,
        resetTriggered,
        resetReason,
        newlyLearned,
        newlyMatched,
        recommendation: this.computeRecommendation()
      };
    }

    _pruneImpossibleDuplicates() {
      const byIcon = new Map();
      for (let r = 0; r < this.rows; r++) {
        for (let c = 0; c < this.cols; c++) {
          const cell = this.cells[r][c];
          if (!cell.iconId) continue;
          if (!byIcon.has(cell.iconId)) byIcon.set(cell.iconId, []);
          byIcon.get(cell.iconId).push(cell);
        }
      }

      for (const [, list] of byIcon.entries()) {
        if (list.length <= 2) continue;
        // Sort by priority: matched > currently visible > manual > confidence > seenCount
        list.sort((a, b) => {
          const sa = (a.matched ? 100 : 0) + (a.liveState === 'flipped' || a.liveState === 'mismatch' ? 20 : 0) + (a.manual ? 10 : 0) + a.confidence * 5 + Math.min(3, a.seenCount) * 0.5;
          const sb = (b.matched ? 100 : 0) + (b.liveState === 'flipped' || b.liveState === 'mismatch' ? 20 : 0) + (b.manual ? 10 : 0) + b.confidence * 5 + Math.min(3, b.seenCount) * 0.5;
          return sb - sa;
        });
        // Clear excess low-confidence ghosts beyond 2 (never clear currently matched or visible cells)
        for (let i = 2; i < list.length; i++) {
          const stale = list[i];
          if (!stale.matched && stale.liveState === 'back' && !stale.manual) {
            stale.iconId = null;
            stale.confidence = 0;
            stale.seenCount = 0;
            stale.thumb = null;
          }
        }
      }
    }

    /**
     * Compute the optimal next action from the current persistent memory + live board state.
     */
    computeRecommendation() {
      const totalCards = this.rows * this.cols;
      const totalPairs = Math.floor(totalCards / 2);

      const matchedCells = [];
      const unmatchedCells = [];
      const activeFlipped = []; // currently face-up and not matched (1st card of a turn!)
      const activeMismatch = [];
      const unseenCells = [];
      const knownUnmatchedByIcon = new Map();

      for (let r = 0; r < this.rows; r++) {
        for (let c = 0; c < this.cols; c++) {
          const cell = this.cells[r][c];
          if (cell.matched) {
            matchedCells.push(cell);
            continue;
          }
          unmatchedCells.push(cell);
          if (cell.liveState === 'flipped') activeFlipped.push(cell);
          if (cell.liveState === 'mismatch') activeMismatch.push(cell);

          if (cell.iconId) {
            if (!knownUnmatchedByIcon.has(cell.iconId)) knownUnmatchedByIcon.set(cell.iconId, []);
            knownUnmatchedByIcon.get(cell.iconId).push(cell);
          } else {
            unseenCells.push(cell);
          }
        }
      }

      const matchedPairs = Math.floor(matchedCells.length / 2);

      // Build list of all ready-to-match known pairs among unmatched cells
      const readyPairs = [];
      const singletons = [];
      let pairIdx = 1;
      for (const [iconId, list] of knownUnmatchedByIcon.entries()) {
        if (list.length >= 2) {
          readyPairs.push({
            pairIndex: pairIdx++,
            iconId,
            meta: this.getMeta(iconId),
            a: list[0],
            b: list[1]
          });
        } else if (list.length === 1) {
          singletons.push({
            iconId,
            meta: this.getMeta(iconId),
            cell: list[0]
          });
        }
      }

      // Sort ready pairs so any pair containing an activeFlipped card comes FIRST!
      readyPairs.sort((p1, p2) => {
        const a1 = (p1.a.liveState === 'flipped' || p1.b.liveState === 'flipped') ? 1 : 0;
        const a2 = (p2.a.liveState === 'flipped' || p2.b.liveState === 'flipped') ? 1 : 0;
        if (a1 !== a2) return a2 - a1;
        if (p1.a.r !== p2.a.r) return p1.a.r - p2.a.r;
        return p1.a.c - p2.a.c;
      });
      readyPairs.forEach((p, i) => { p.pairIndex = i + 1; });

      const stats = {
        totalCards,
        totalPairs,
        matchedCards: matchedCells.length,
        matchedPairs,
        knownUnmatchedCards: unmatchedCells.length - unseenCells.length,
        unseenCards: unseenCells.length,
        readyPairCount: readyPairs.length,
        activeFlippedCount: activeFlipped.length
      };

      // Priority 0: Victory!
      if (unmatchedCells.length === 0) {
        return {
          status: 'victory',
          headline: `🎉 Hoàn thành bàn ${this.cols}×${this.rows}! (${totalPairs}/${totalPairs} cặp)`,
          subline: 'Sẵn sàng cho ván mới — bật ván tiếp theo để bot tự reset trí nhớ',
          activeCell: null,
          urgentTarget: null,
          readyPairs: [],
          singletons: [],
          probeCell: null,
          lastPair: null,
          stats
        };
      }

      // Priority 1: Player currently has 1 card flipped up AND we know its twin!
      if (activeFlipped.length === 1 && activeMismatch.length === 0) {
        const open = activeFlipped[0];
        if (open.iconId) {
          const group = knownUnmatchedByIcon.get(open.iconId) || [];
          const twin = group.find((cell) => cell.r !== open.r || cell.c !== open.c);
          if (twin) {
            const meta = this.getMeta(open.iconId);
            return {
              status: 'active_match',
              headline: `⚡ BẤM NGAY ${formatCoord(twin.r, twin.c)} để ghép ${meta.emoji} ${meta.name}!`,
              subline: `Đang mở ${formatCoord(open.r, open.c)} · Đã ghép ${matchedPairs}/${totalPairs} cặp`,
              activeCell: open,
              urgentTarget: twin,
              readyPairs,
              singletons,
              probeCell: null,
              lastPair: null,
              stats
            };
          }
        }
      }

      // Priority 2: Only 2 unmatched cards left on the entire board -> MUST be the last pair!
      if (unmatchedCells.length === 2) {
        const [a, b] = unmatchedCells;
        const meta = a.iconId ? this.getMeta(a.iconId) : (b.iconId ? this.getMeta(b.iconId) : null);
        const iconLabel = meta ? `${meta.emoji} ${meta.name}` : 'Cặp cuối cùng';
        return {
          status: 'last_pair',
          headline: `🏆 Ghép cặp cuối (${iconLabel}): ${formatCoord(a.r, a.c)} ↔ ${formatCoord(b.r, b.c)}`,
          subline: `Chỉ còn 2 thẻ cuối cùng trên bàn!`,
          activeCell: activeFlipped[0] || null,
          urgentTarget: activeFlipped.length === 1 ? (activeFlipped[0] === a ? b : a) : null,
          readyPairs,
          singletons,
          probeCell: null,
          lastPair: [a, b],
          stats
        };
      }

      // Priority 3: Player has 1 card flipped up, its twin is NOT yet in memory -> probe an unseen (?) card!
      if (activeFlipped.length === 1 && activeMismatch.length === 0) {
        const open = activeFlipped[0];
        const openMeta = open.iconId ? this.getMeta(open.iconId) : null;
        // Pick closest unseen card (or first unseen in reading order)
        const probe = pickBestProbe(unseenCells, open);
        if (probe) {
          return {
            status: 'probe_second',
            headline: `🔍 Lật thẻ mới ${formatCoord(probe.r, probe.c)} (tìm cặp ${openMeta ? openMeta.emoji + ' ' + openMeta.name : ''})`,
            subline: readyPairs.length > 0
              ? `Sau lượt này có ${readyPairs.length} cặp đã nhớ sẵn sàng ghép!`
              : `Đừng lật các thẻ đã nhớ khác · Còn ${unseenCells.length} thẻ chưa lật`,
            activeCell: open,
            urgentTarget: null,
            readyPairs,
            singletons,
            probeCell: probe,
            lastPair: null,
            stats
          };
        }
      }

      // Priority 4: We have >= 1 known unmatched pair ready in memory!
      if (readyPairs.length > 0) {
        const top = readyPairs[0];
        const extra = readyPairs.length > 1 ? ` (+${readyPairs.length - 1} cặp sẵn sàng khác)` : '';
        return {
          status: 'ready_pair',
          headline: `🎯 Ghép ${top.meta.emoji} ${top.meta.name}: ${formatCoord(top.a.r, top.a.c)} ↔ ${formatCoord(top.b.r, top.b.c)}`,
          subline: `Đã nhớ ${stats.knownUnmatchedCards} thẻ${extra} · Đã ghép ${matchedPairs}/${totalPairs} cặp`,
          activeCell: null,
          urgentTarget: null,
          readyPairs,
          singletons,
          probeCell: unseenCells[0] || null,
          lastPair: null,
          stats
        };
      }

      // Priority 5: Explore next unseen (?) card systematically!
      const probe = unseenCells[0] || unmatchedCells[0];
      return {
        status: 'probe_new',
        headline: `🔍 Lật thẻ chưa biết: ${formatCoord(probe.r, probe.c)}`,
        subline: `Đã nhớ ${stats.knownUnmatchedCards} thẻ lẻ · Còn ${unseenCells.length} thẻ chưa lật · Đã ghép ${matchedPairs}/${totalPairs} cặp`,
        activeCell: null,
        urgentTarget: null,
        readyPairs: [],
        singletons,
        probeCell: probe,
        lastPair: null,
        stats
      };
    }
  }

  function pickBestProbe(unseenCells, refCell) {
    if (!unseenCells.length) return null;
    if (!refCell) return unseenCells[0];
    // Prefer the first unseen card in reading order (easy for human eyes to follow cleanly)
    // unless an unseen card is right next to refCell on the same row.
    return unseenCells[0];
  }

  return {
    MemoryTracker,
    getIconMeta,
    formatCoord
  };
});
