/*
 * tariff.js
 *
 * Zones, dimensional weight and fuel. Carried over from the old booking system
 * (booking/lib/tariff.js).
 *
 * Weights are POUNDS, sizes are INCHES, money is DOLLARS, dates are MM/DD/YYYY.
 */
'use strict';

// from + to => zone. The chart never changes while we are running
var zoneCache = {};
var zoneCount = 0;

// BK-204: same as the chart on the wall in dispatch.
// row = first digit of the from zip, column = first digit of the to zip
var CHART = [
  '2345566788',
  '3235455678',
  '4324465678',
  '5542465578',
  '5444254568',
  '6566524557',
  '6555442457',
  '7665554256',
  '8777655524',
  '8888877642',
];

// BK-611: the carriers changed the divisor again. Newest first!!
var DIVISORS = [
  ['01/22/2017', 139],
  ['01/03/2011', 166],
  ['01/01/1970', 194],
];

function Tariff(opts) {
  opts = opts || {};
  this.date = opts.date;
  this.fuelPercent = opts.fuelPercent || 0;
}

// '07/04/2016' => 20160704, so that dates can be compared
function dateNumber(s) {
  var p = s.split('/');
  return p[2] * 10000 + p[0] * 100 + p[1] * 1;
}

// BK-377: Alaska, Hawaii and Puerto Rico share a first digit with places next door
function area(zip3) {
  var n = parseInt(zip3, 10);
  if (n >= 995) return 'AK';
  if (n >= 967 && n <= 969) return 'HI';
  if (n >= 6 && n <= 9) return 'PR';
  return zip3.charAt(0);
}

function money(n) {
  // BK-1187: without the .0000001 some invoices are a penny short. DO NOT REMOVE
  return Math.round((n + 0.0000001) * 100) / 100;
}

Tariff.prototype.zone = function (from, to, cb) {
  var a = String(from).replace(/\D/g, '').substr(0, 3);
  var b = String(to).replace(/\D/g, '').substr(0, 3);
  var key = a + b;
  var z;

  if (a.length < 3 || b.length < 3) return cb('BAD ZIP');
  if (zoneCache[key]) return cb(null, zoneCache[key]);

  if (a == b) {
    z = 1;
  } else if (area(a) == area(b)) {
    z = 2;
  } else if (area(a).length > 1 || area(b).length > 1) {
    z = 8;
  } else {
    z = parseInt(CHART[area(a)].charAt(area(b)), 10);
  }

  // BK-902: ran out of memory during the peak season
  if (zoneCount > 5000) {
    zoneCache = {};
    zoneCount = 0;
  }
  zoneCache[key] = z;
  zoneCount++;

  process.nextTick(function () {
    cb(null, z);
  });
};

// Actual or dimensional weight, whichever is higher, up to the next whole pound
Tariff.prototype.weight = function (piece) {
  var today = dateNumber(this.date);
  var divisor = 139;
  var dim, lbs, i;

  for (i = 0; i < DIVISORS.length; i++) {
    if (today >= dateNumber(DIVISORS[i][0])) {
      divisor = DIVISORS[i][1];
      break;
    }
  }

  dim = (Math.round(piece.l) * Math.round(piece.w) * Math.round(piece.h)) / divisor;
  lbs = dim > piece.lbs ? dim : piece.lbs;

  // BK-923: 454 g on the scale is one pound, not two
  lbs = Math.ceil(lbs - 0.01);
  return lbs < 1 ? 1 : lbs;
};

// rates(zone, lbs, next) looks up the price of one piece and calls next(err, dollars)
Tariff.prototype.price = function (from, to, pieces, rates, cb) {
  var self = this;
  var out = [];
  var base = 0;

  self.zone(from, to, function (err, zone) {
    if (err) return cb(err);

    function next(i) {
      var lbs, fuel;

      if (i == pieces.length) {
        fuel = (base * self.fuelPercent) / 100;
        return cb(null, {
          zone: zone,
          pieces: out,
          base: money(base),
          fuel: money(fuel),
          total: money(base + fuel),
        });
      }

      lbs = self.weight(pieces[i]);
      rates(zone, lbs, function (err2, amount) {
        if (err2) return cb(err2);
        out.push({ lbs: lbs, amount: amount });
        base += amount;
        next(i + 1);
      });
    }

    next(0);
  });
};

module.exports = { Tariff: Tariff };
