import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

let dir: string;
let lines: string[];

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "mcbot-logger-fallback-"));
  lines = [];
  vi.spyOn(process, "cwd").mockReturnValue(dir);
  vi.spyOn(process.stdout, "write").mockImplementation((chunk: unknown) => {
    lines.push(String(chunk));
    return true;
  });
  vi.resetModules();
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

function countContaining(text: string): number {
  return lines.filter((line) => line.includes(text)).length;
}

describe("logger without a writable log directory", () => {
  it("keeps logging to stdout and warns once when the directory cannot be created", async () => {
    vi.spyOn(fs, "mkdirSync").mockImplementation(() => {
      throw new Error("EACCES: permission denied");
    });
    const { log } = await import("../../src/core/utils/logger.js");

    expect(() => {
      log.info("t", "first line");
      log.info("t", "second line");
    }).not.toThrow();

    expect(countContaining("first line")).toBe(1);
    expect(countContaining("second line")).toBe(1);
    expect(countContaining("File logging unavailable")).toBe(1);
    expect(countContaining("EACCES: permission denied")).toBe(1);
  });

  it("keeps logging to stdout and warns once when the log file fails to open", async () => {
    // A directory in place of bot.log makes the stream fail asynchronously.
    fs.mkdirSync(path.join(dir, "logs", "bot.log"), { recursive: true });
    const { log } = await import("../../src/core/utils/logger.js");

    expect(() => log.info("t", "first line")).not.toThrow();
    await vi.waitFor(() => {
      expect(countContaining("File logging disabled")).toBe(1);
    });
    expect(() => log.info("t", "second line")).not.toThrow();

    expect(countContaining("first line")).toBe(1);
    expect(countContaining("second line")).toBe(1);
    expect(countContaining("File logging disabled")).toBe(1);
  });
});
