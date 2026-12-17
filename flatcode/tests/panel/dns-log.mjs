// A name server that knows only the names given to it and writes down every name it is asked for.
//   node dns-log.mjs <log file> server=10.0.0.2 ...
import dgram from "node:dgram";
import { appendFileSync, writeFileSync } from "node:fs";
const [file, ...pairs] = process.argv.slice(2), known = new Map(pairs.map((p) => p.split("=")));
writeFileSync(file, "");
const socket = dgram.createSocket("udp4");
socket.on("message", (q, from) => {
  const labels = []; let at = 12;
  while (q[at]) { labels.push(q.toString("latin1", at + 1, at + 1 + q[at])); at += q[at] + 1; }
  const name = labels.join(".").toLowerCase(), type = q.readUInt16BE(at + 1), ip = type === 1 ? known.get(name) : undefined;
  if (!known.has(name)) appendFileSync(file, name + "\n");
  const head = Buffer.from(q.subarray(0, at + 5)); head.writeUInt16BE(known.has(name) ? 0x8180 : 0x8183, 2); head.writeUInt16BE(ip ? 1 : 0, 6); head.writeUInt32BE(0, 8);
  const answer = ip ? Buffer.concat([Buffer.from([0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4]), Buffer.from(ip.split(".").map(Number))]) : Buffer.alloc(0);
  socket.send(Buffer.concat([head, answer]), from.port, from.address);
});
socket.bind(53, () => console.log("name server ready"));
