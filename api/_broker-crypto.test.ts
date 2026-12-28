import { afterEach, describe, expect, it } from "vitest";
import { accountRef, brokerKey, open, seal } from "./_broker-crypto";

const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
});
const keyFrom = (secret: string) => {
  process.env.BROKER_KEY = secret;
  return brokerKey()!;
};
const credentials = { token: "123456789012345678901234", queryId: "987654" };

describe("broker credentials", () => {
  it("come back only with the same key, owner and broker", () => {
    const key = keyFrom("a".repeat(32));
    const sealed = seal(key, "user-1", "ibkr", credentials);
    expect(open(key, "user-1", "ibkr", sealed)).toEqual(credentials);
    expect(() => open(key, "user-2", "ibkr", sealed)).toThrow();
    expect(() => open(key, "user-1", "other", sealed)).toThrow();
    expect(() => open(keyFrom("b".repeat(32)), "user-1", "ibkr", sealed)).toThrow();
  });

  it("are not readable in what is stored, and never look the same twice", () => {
    const key = keyFrom("a".repeat(32));
    const sealed = seal(key, "user-1", "ibkr", credentials);
    expect(sealed).not.toContain(credentials.token);
    expect(Buffer.from(sealed.split(".")[3], "base64url").toString("latin1")).not.toContain(credentials.token);
    expect(seal(key, "user-1", "ibkr", credentials)).not.toBe(sealed);
  });

  it("fail when a single character was changed", () => {
    const key = keyFrom("a".repeat(32));
    const parts = seal(key, "user-1", "ibkr", credentials).split(".");
    parts[3] = (parts[3][0] === "A" ? "B" : "A") + parts[3].slice(1);
    expect(() => open(key, "user-1", "ibkr", parts.join("."))).toThrow();
  });

  it("need a real secret", () => {
    delete process.env.BROKER_KEY;
    delete process.env.SNAPSHOT_SECRET;
    expect(brokerKey()).toBeNull();
    process.env.BROKER_KEY = "short";
    expect(brokerKey()).toBeNull();
  });

  it("recognise an account without keeping its number", () => {
    const key = keyFrom("a".repeat(32));
    expect(accountRef(key, "U1234567")).toBe(accountRef(key, "U1234567"));
    expect(accountRef(key, "U1234567")).not.toContain("1234567");
  });
});
