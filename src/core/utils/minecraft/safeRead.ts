/**
 * A read that degrades to a fallback, for views assembled from several stores.
 */
import { errMsg } from "../error.js";
import { log } from "../logger.js";

export async function safe<T>(label: string, fallback: T, read: () => Promise<T> | T): Promise<T> {
  try {
    return await read();
  } catch (err) {
    log.warn("web", `Player detail: ${label} unavailable: ${errMsg(err)}`);
    return fallback;
  }
}
