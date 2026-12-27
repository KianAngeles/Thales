import { createPublicKey, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import { connect, createServer, isIP, type AddressInfo, type Socket } from "node:net";
import { TLSSocket } from "node:tls";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

// Node can check certificates but not make them, so these few functions write
// one out by hand. Nothing is kept: each run makes its own, so there is no key
// in the repository and nothing to expire.

const part = (tag: number, ...content: Buffer[]) => {
  const body = Buffer.concat(content);
  const size = body.length < 128 ? [body.length] : body.length < 256 ? [0x81, body.length] : [0x82, body.length >> 8, body.length & 255];
  return Buffer.concat([Buffer.from([tag, ...size]), body]);
};
const list = (...content: Buffer[]) => part(0x30, ...content);
const id = (hex: string) => part(0x06, Buffer.from(hex, "hex"));
const yes = part(0x01, Buffer.from([255]));
const ecdsaSha256 = list(id("2a8648ce3d040302"));
const personName = (name: string) => list(part(0x31, list(id("550403"), part(0x0c, Buffer.from(name)))));
const time = (days: number) =>
  part(0x17, Buffer.from(new Date(Date.now() + days * 86_400_000).toISOString().replace(/^..|[-:T]|\.\d+/g, "")));

function certificate(subject: string, key: KeyObject, issuer: string, issuerKey: KeyObject, names?: string[]) {
  const extension = names
    ? list(id("551d11"), part(0x04, list(...names.map((name) =>
        isIP(name) === 4 ? part(0x87, Buffer.from(name.split(".").map(Number))) : part(0x82, Buffer.from(name))))))
    : list(id("551d13"), yes, part(0x04, list(yes)));
  const body = list(
    part(0xa0, part(0x02, Buffer.from([2]))),
    part(0x02, Buffer.concat([Buffer.from([1]), randomBytes(8)])),
    ecdsaSha256,
    personName(issuer),
    list(time(-1), time(30)),
    personName(subject),
    createPublicKey(key).export({ type: "spki", format: "der" }),
    part(0xa3, list(extension)),
  );
  const der = list(body, ecdsaSha256, part(0x03, Buffer.from([0]), sign("sha256", body, issuerKey)));
  return `-----BEGIN CERTIFICATE-----\n${der.toString("base64").replace(/(.{64})/g, "$1\n").trimEnd()}\n-----END CERTIFICATE-----\n`;
}

const newKey = () => generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey;

/** A root certificate, and server certificates it signs for the names given. */
export function createAuthority(name = "Test Root") {
  const rootKey = newKey();

  return {
    root: certificate(name, rootKey, name, rootKey),
    issue(...names: string[]) {
      const key = newKey();
      return {
        cert: certificate("Test Server", key, name, rootKey, names),
        key: key.export({ type: "pkcs8", format: "pem" }) as string,
      };
    },
  };
}

/** A real Postgres in memory, for the servers below to stand in front of. */
export async function startPostgres() {
  const db = new PGlite();
  const server = new PGLiteSocketServer({ db, port: 0, host: "127.0.0.1", maxConnections: 20 });
  await server.start();

  return {
    port: Number(server.getServerConn().split(":")[1]),
    stop: async () => { await server.stop(); await db.close(); },
  };
}

/** Postgres behind encryption, or without any when no certificate is given. */
export async function startDatabaseServer(postgresPort: number, tls?: { cert: string; key: string }) {
  // What the server was sent without encryption, and through it.
  const seen = { clear: "", encrypted: "" };
  const sockets = new Set<Socket>();

  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("error", () => {});
    socket.once("data", (first) => {
      const asksForEncryption = first.length === 8 && first.readInt32BE(4) === 80877103;
      if (asksForEncryption && tls) {
        socket.write("S");
        const secure = new TLSSocket(socket, { isServer: true, ...tls });
        secure.on("data", (data) => { seen.encrypted += data.toString("latin1"); });
        join(secure);
      } else if (asksForEncryption) {
        socket.write("N");
        socket.on("data", (data) => { seen.clear += data.toString("latin1"); });
        join(socket);
      } else {
        seen.clear += first.toString("latin1");
        join(socket, first);
      }
    });
  });

  function join(client: Socket, first?: Buffer) {
    const postgres = connect(postgresPort, "127.0.0.1");
    sockets.add(postgres);
    if (first) postgres.write(first);
    client.on("error", () => postgres.destroy());
    postgres.on("error", () => client.destroy());
    client.pipe(postgres).pipe(client);
  }

  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));

  return {
    port: (server.address() as AddressInfo).port,
    seen,
    stop: () => {
      for (const socket of sockets) socket.destroy();
      server.close();
    },
  };
}
