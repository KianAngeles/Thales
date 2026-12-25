/**
 * How Thales connects to its database: encrypted, and only to a server whose
 * certificate Supabase signed for the name in the address. A database on this
 * computer is the one exception.
 *
 * Plain .mjs so the scripts and prisma.config.ts can import it under bare node.
 */
import { X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import { isIPv4 } from "node:net";
import path from "node:path";
import { Client } from "pg";

const certificatePath = () => path.join(process.cwd(), "certs", "supabase-ca.crt");

function readCertificate() {
  try {
    const certificate = readFileSync(certificatePath(), "utf8");
    // Throws if it isn't one. Node takes an empty file to mean any public
    // certificate will do.
    new X509Certificate(certificate);
    return certificate;
  } catch {
    throw new Error("The database certificate, certs/supabase-ca.crt, is missing or can't be read. Nothing connects without it.");
  }
}

/** One slash is a local socket. Two can be another computer on Windows. */
function isThisComputer(host) {
  return ["localhost", "::1", "[::1]"].includes(host) || (isIPv4(host) && host.startsWith("127.")) || /^\/(?![\\/])/.test(host);
}

/** Settings in an address that change how it is encrypted. They win over the `ssl` option. */
const isEncryptionSetting = (name) => /^(ssl|uselibpqcompat$)/i.test(name);

/** Leaves every other character alone, so the driver reads the rest as it would have. */
function withoutEncryptionSettings(address) {
  const [, before, query, fragment] = /^([^?#]*)\??([^#]*)(.*)$/s.exec(address);
  const kept = query.split("&").filter((setting) => {
    // The driver ignores tabs and line breaks, even inside a name.
    const [name = ""] = new URLSearchParams(setting.replace(/[\t\r\n]/g, "")).keys();
    return !isEncryptionSetting(name);
  }).join("&");
  return before + (kept && `?${kept}`) + fragment;
}

/** Why the server was refused, or the error as it came. The driver's own words can hold the server's name. */
function explainRefusal(client, error) {
  const { authorizationError } = client.connection.stream;
  let reason;

  if (authorizationError) {
    reason = authorizationError === "ERR_TLS_CERT_ALTNAME_INVALID"
      ? "the server's certificate is for another name"
      : "the server's certificate could not be trusted";
  } else if (/ SSL connections?$/.test(error.message)) {
    reason = "the server did not offer encryption";
  }

  return reason ? new RefusedConnection(`The database connection was refused: ${reason}.`, error.code) : error;
}

export class RefusedConnection extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

/** A client whose errors say why a server was refused, and never where it is. */
export class CheckedClient extends Client {
  connect(callback) {
    if (!callback) {
      return super.connect().catch((error) => { throw explainRefusal(this, error); });
    }
    return super.connect((error, ...rest) => callback(error && explainRefusal(this, error), ...rest));
  }
}

/**
 * The driver's options for an address. Every connection must come from here.
 *
 * @param {string | undefined} address
 * @returns {{ connectionString: string | undefined, ssl?: import("node:tls").ConnectionOptions, Client: typeof CheckedClient }}
 */
export function databaseConnection(address = "") {
  const connectionString = withoutEncryptionSettings(address);
  // The host the driver itself makes of the very address it will be given.
  const { host } = new Client({ connectionString });

  if (isThisComputer(host)) return { connectionString, Client: CheckedClient };

  return {
    connectionString,
    // The host is for an address with a number, which the driver leaves unchecked.
    ssl: { ca: readCertificate(), rejectUnauthorized: true, minVersion: "TLSv1.2", host },
    Client: CheckedClient,
  };
}

/**
 * The same for Prisma's command line, which reads its own settings from the
 * address. `require` alone would encrypt without checking. What comes back is
 * always the parsed address, so Prisma can't read it another way.
 *
 * @param {string | undefined} address
 */
export function prismaAddress(address) {
  if (!address) return address;

  // The original error would print the address.
  const url = URL.canParse(address) && new URL(address);
  if (!/^postgres(ql)?:$/.test(url.protocol)) throw new Error("The database address can't be read.");
  url.hash = "";

  const hosts = [url.hostname, ...url.searchParams.getAll("host")];
  if (hosts.every(isThisComputer)) return url.toString();

  readCertificate();
  for (const name of [...url.searchParams.keys()]) if (isEncryptionSetting(name)) url.searchParams.delete(name);
  url.searchParams.set("sslmode", "require");
  url.searchParams.set("sslaccept", "strict");
  url.searchParams.set("sslcert", certificatePath());
  // For Prisma Studio, whose driver ignores the two above.
  url.searchParams.set("sslrootcert", "system");
  return url.toString();
}
