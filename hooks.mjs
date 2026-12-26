/**
 * Magpie gateway hooks for Magpie Pet.
 * Read-only observer: never rewrites requests, only updates live pet activity state.
 */
import { onHookRequest, onHookResponse } from "./lib/state.mjs";

export function onRequest(body, ctx) {
  try {
    onHookRequest(body, ctx);
  } catch {
    // never interfere with gateway traffic
  }
  return undefined;
}

export function onResponse(reply, ctx) {
  try {
    onHookResponse(reply, ctx);
  } catch {
    // never interfere with gateway traffic
  }
}
