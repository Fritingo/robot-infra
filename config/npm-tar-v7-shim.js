"use strict";

// CommonJS compatibility shim allowing npm@12 (pacote, libnpmdiff, npm pack)
// to run directly on authentic node-tar >= 8.1.x (Web Streams / Promises API),
// eliminating the 21 tar < 8.0.2 HIGH CVEs (CVE-2026-140118 .. CVE-2026-140252).
// TRACKING: Temporary shim — remove this file and the Dockerfile patch step once
// Node.js 22 LTS ships with bundled npm containing tar >= 8.1.10.
const { Readable, Writable } = require("node:stream");
const tar8 = require("./index.min.js");
const { Minipass } = require("minipass");

function normalizeOpts(opts) {
  if (!opts || typeof opts !== "object") return {};
  const o = { ...opts };
  if (o.onentry && !o.onEntry) {
    const origOnEntry = o.onentry;
    o.onEntry = (entry) => origOnEntry(entry);
  }
  return o;
}

function makeWritableExtractor(fn, opts, fileList) {
  const chunks = [];
  const stream = new Writable({
    write(chunk, _enc, cb) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      cb();
    },
    final(cb) {
      const buf = Buffer.concat(chunks);
      const o = normalizeOpts(opts);
      o.input = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
      Promise.resolve(fn(o, fileList))
        .then(() => {
          stream.emit("end");
          cb();
        })
        .catch((err) => cb(err));
    },
  });
  return stream;
}

function makeSyncListStream(opts, fileList) {
  const chunks = [];
  const mp = new Minipass();
  const origWrite = mp.write.bind(mp);
  const origEnd = mp.end.bind(mp);
  mp.write = function (chunk, encoding, cb) {
    if (chunk !== undefined && chunk !== null) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
    }
    if (typeof encoding === "function") cb = encoding;
    if (typeof cb === "function") cb();
    return true;
  };
  mp.end = function (chunk, encoding, cb) {
    if (typeof chunk === "function") {
      cb = chunk;
      chunk = undefined;
    } else if (typeof encoding === "function") {
      cb = encoding;
      encoding = undefined;
    }
    if (chunk !== undefined && chunk !== null) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
    }
    const buf = Buffer.concat(chunks);
    const o = normalizeOpts(opts);
    o.input = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    try {
      tar8.listSync(o, fileList);
    } catch (err) {
      mp.emit("error", err);
    }
    return origEnd(undefined, undefined, cb);
  };
  void origWrite;
  return mp;
}

function extract(opts, fileList, cb) {
  if (typeof fileList === "function") {
    cb = fileList;
    fileList = undefined;
  }
  const o = normalizeOpts(opts);
  if (o.file || o.input) {
    const p = tar8.extract(o, fileList);
    if (typeof cb === "function") {
      p.then(() => cb(), (err) => cb(err));
      return;
    }
    return p;
  }
  return makeWritableExtractor(tar8.extract, o, fileList);
}

function list(opts, fileList, cb) {
  if (typeof fileList === "function") {
    cb = fileList;
    fileList = undefined;
  }
  const o = normalizeOpts(opts);
  if (o.file || o.input) {
    const p = tar8.list(o, fileList);
    if (typeof cb === "function") {
      p.then(() => cb(), (err) => cb(err));
      return;
    }
    return p;
  }
  return makeSyncListStream(o, fileList);
}

function create(opts, fileList, cb) {
  if (typeof fileList === "function") {
    cb = fileList;
    fileList = undefined;
  }
  const o = normalizeOpts(opts);
  if (o.file) {
    const p = tar8.create(o, fileList);
    if (typeof cb === "function") {
      p.then(() => cb(), (err) => cb(err));
      return;
    }
    return p;
  }
  const webStream = tar8.create(o, fileList);
  const mp = new Minipass();
  Readable.fromWeb(webStream)
    .on("error", (err) => mp.emit("error", err))
    .pipe(mp);
  return mp;
}

module.exports = Object.assign({}, tar8, {
  extract,
  x: extract,
  list,
  t: list,
  create,
  c: create,
});
