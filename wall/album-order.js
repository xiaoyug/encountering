/* Photo-wall order rules. Pure functions, no DOM, so the browser and the tests
 * use the same logic.
 *
 * Every row cycles the full unique album in album order. Row r starts at album
 * index r (row 0 at A, row 1 at B, row 2 at C…, wrapping). So with two photos
 * the rows read A,B,A,B / B,A,B,A, and with three rows the third row starts at
 * A again (row 2 -> index 2 % 2 = 0). A row is always a whole number of cycles,
 * so the seam where it wraps (end of the last cycle -> start of the first) is
 * "previous photo -> next photo", never the same photo twice, when the album has
 * two or more photos. With one photo it repeats, which cannot be avoided.
 */
(function (root) {
  function shuffle(list, rand) {
    var out = list.slice();
    var r = rand || Math.random;
    for (var i = out.length - 1; i > 0; i--) {
      var j = Math.floor(r() * (i + 1));
      var t = out[i]; out[i] = out[j]; out[j] = t;
    }
    return out;
  }

  // Album index where row `rowIndex` starts.
  function startIndex(rowIndex, n) {
    return n > 0 ? ((rowIndex % n) + n) % n : 0;
  }

  // Album index that follows the photo `id` (0 when `id` is not in the album).
  function indexAfter(ids, id) {
    var i = ids.indexOf(id);
    return i < 0 || !ids.length ? 0 : (i + 1) % ids.length;
  }

  // One cycle of ids, beginning at album index `start`.
  function cycleIds(ids, start) {
    var out = [];
    for (var k = 0; k < ids.length; k++) out.push(ids[(start + k) % ids.length]);
    return out;
  }

  // A row's id sequence made of `cycles` whole cycles, starting at the row's offset.
  function rowSequence(ids, rowIndex, cycles) {
    var out = [];
    var start = startIndex(rowIndex, ids.length);
    for (var c = 0; c < cycles; c++) out = out.concat(cycleIds(ids, start));
    return out;
  }

  // Grow a (possibly rotated) row by one more whole cycle, continuing after its last photo.
  function appendCycle(seq, ids) {
    if (!ids.length) return seq.slice();
    var last = seq.length ? seq[seq.length - 1] : null;
    return seq.concat(cycleIds(ids, last == null ? 0 : indexAfter(ids, last)));
  }

  // A new upload goes to the end of the album. In a row it is inserted after every
  // copy of the previous last photo, so the row stays one cyclic run of the album.
  function insertNew(seq, prevLastId, newId) {
    var out = [];
    for (var i = 0; i < seq.length; i++) {
      out.push(seq[i]);
      if (seq[i] === prevLastId) out.push(newId);
    }
    return out;
  }

  function removeId(seq, id) {
    return seq.filter(function (x) { return x !== id; });
  }

  // True when the same photo sits next to itself (wrap = also check last -> first).
  function hasAdjacentDuplicate(seq, wrap) {
    for (var i = 1; i < seq.length; i++) if (seq[i] === seq[i - 1]) return true;
    return !!(wrap && seq.length > 1 && seq[0] === seq[seq.length - 1]);
  }

  // True when two rows show the same photo in the same column (start layout check).
  function sameColumnCollision(a, b) {
    var n = Math.min(a.length, b.length);
    for (var i = 0; i < n; i++) if (a[i] === b[i]) return true;
    return false;
  }

  var api = {
    shuffle: shuffle,
    startIndex: startIndex,
    indexAfter: indexAfter,
    cycleIds: cycleIds,
    rowSequence: rowSequence,
    appendCycle: appendCycle,
    insertNew: insertNew,
    removeId: removeId,
    hasAdjacentDuplicate: hasAdjacentDuplicate,
    sameColumnCollision: sameColumnCollision
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.MushenzhenOrder = api;
})(typeof window !== "undefined" ? window : globalThis);
