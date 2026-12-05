import test from "node:test";
import assert from "node:assert/strict";
import order from "./album-order.js";

function ids(n) { return Array.from({ length: n }, function (_, i) { return String.fromCharCode(65 + i); }); }
// A row the way the wall builds it: whole cycles until it is long enough.
function row(album, r, cycles) { return order.rowSequence(album, r, cycles); }
function rotate(seq, k) { return seq.slice(k).concat(seq.slice(0, k)); }

test("2 photos: row 1 is A,B,A,B and row 2 is B,A,B,A, row 3 starts at A again", function () {
  var album = ids(2);
  assert.deepEqual(row(album, 0, 2), ["A", "B", "A", "B"]);
  assert.deepEqual(row(album, 1, 2), ["B", "A", "B", "A"]);
  assert.deepEqual(row(album, 2, 2), ["A", "B", "A", "B"]);
});

test("no photo is next to itself in a row (including the wrap seam), for 2, 3 and 5 photos on 2 and 3 rows", function () {
  [2, 3, 5, 8].forEach(function (n) {
    [2, 3].forEach(function (rowCount) {
      for (var r = 0; r < rowCount; r++) {
        [1, 2, 3, 4].forEach(function (cycles) {
          var seq = row(ids(n), r, cycles);
          assert.equal(order.hasAdjacentDuplicate(seq, true), false, n + " photos, row " + r + ", " + cycles + " cycles");
        });
      }
    });
  });
});

test("neighbouring rows never start on the same photo or share a column at the start", function () {
  [2, 3, 5].forEach(function (n) {
    var album = ids(n);
    for (var r = 0; r < 2; r++) {
      var a = row(album, r, 3);
      var b = row(album, r + 1, 3);
      assert.notEqual(a[0], b[0], n + " photos: rows " + r + " and " + (r + 1) + " start differently");
      assert.equal(order.sameColumnCollision(a, b), false, n + " photos: rows " + r + "/" + (r + 1) + " share no column");
    }
  });
});

test("1 photo repeats, as it must", function () {
  assert.deepEqual(row(["A"], 0, 3), ["A", "A", "A"]);
  assert.deepEqual(row(["A"], 1, 2), ["A", "A"]);
});

test("a rotated row (the wall scrolls by moving cards to the other end) can be extended without a clash", function () {
  [2, 3, 5].forEach(function (n) {
    var album = ids(n);
    var seq = row(album, 1, 2);
    for (var k = 0; k < seq.length; k++) {
      var rotated = rotate(seq, k);
      var grown = order.appendCycle(rotated, album);
      assert.equal(order.hasAdjacentDuplicate(grown, true), false, n + " photos rotated by " + k);
    }
  });
});

test("a new upload is inserted after the previous last photo in every row and stays clash-free", function () {
  [1, 2, 3, 5].forEach(function (n) {
    var album = ids(n);
    var next = String.fromCharCode(65 + n);
    var longer = album.concat([next]);
    [0, 1, 2].forEach(function (r) {
      var seq = row(album, r, 3);
      var grown = order.insertNew(seq, album[n - 1], next);
      assert.equal(grown.filter(function (x) { return x === next; }).length, 3, "one new card per cycle");
      if (n >= 2) assert.equal(order.hasAdjacentDuplicate(grown, true), false, n + " photos then +1, row " + r);
      // Still the cyclic album order: every card is followed by its successor in the longer album.
      for (var i = 0; i < grown.length - 1; i++) {
        assert.equal(grown[i + 1], longer[order.indexAfter(longer, grown[i])], "order after insert at " + i);
      }
    });
  });
});

test("removing a photo keeps the rows clash-free (2 or more left)", function () {
  [3, 5].forEach(function (n) {
    var album = ids(n);
    for (var r = 0; r < 3; r++) {
      album.forEach(function (gone) {
        var seq = order.removeId(row(album, r, 3), gone);
        assert.equal(order.hasAdjacentDuplicate(seq, true), false, n + " photos minus " + gone + ", row " + r);
      });
    }
  });
});

test("2 <-> 3 rows: a row added later starts at its own offset and the album is whole", function () {
  var album = ids(5);
  var rows2 = [row(album, 0, 2), row(album, 1, 2)];
  var rows3 = rows2.concat([row(album, 2, 2)]);
  assert.equal(rows3[2][0], "C");
  assert.equal(order.sameColumnCollision(rows3[1], rows3[2]), false);
  rows3.forEach(function (seq) {
    assert.deepEqual(Array.from(new Set(seq)).sort(), album, "every row has the full album");
    assert.equal(order.hasAdjacentDuplicate(seq, true), false);
  });
  // Dropping back to two rows leaves the first two untouched.
  assert.deepEqual(rows3.slice(0, 2), rows2);
});

test("shuffle keeps every photo once and is a different order for some seed", function () {
  var album = ids(10);
  var seed = 7;
  var rand = function () { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  var out = order.shuffle(album, rand);
  assert.deepEqual(out.slice().sort(), album);
  assert.notDeepEqual(out, album);
  assert.deepEqual(album, ids(10), "input is not changed");
});
