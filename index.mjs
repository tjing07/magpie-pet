/**
 * Magpie Pet plugin entry for Magpie's plugin-host.
 * Starts the loopback control service for the sidebar page and manages
 * the floating transparent desktop pet lifecycle.
 */
import { isDesktopRunning, startDesktop } from "./lib/desktop.mjs";
import { startPetServer } from "./lib/server.mjs";
import { DEFAULT_PORT, getConfig, getServiceToken } from "./lib/state.mjs";

export const MagpiePetPlugin = async (ctx, options) => {
  const raw = options?.port ?? DEFAULT_PORT;
  const port = Number(raw);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
    throw new Error("Magpie Pet: invalid service port");
  }

  startPetServer({ port })
    .then(() => {
      const token = getServiceToken();
      if (getConfig().desktopEnabled) {
        startDesktop({ port, token });
        // Re-check shortly after host handoff/reload in case a transient process exited.
        setTimeout(() => {
          if (getConfig().desktopEnabled && !isDesktopRunning()) {
            startDesktop({ port, token });
          }
        }, 4000).unref();
      }
    })
    .catch(async (error) => {
      const message = `Magpie Pet service failed to start: ${error?.message || error}`;
      try {
        await ctx?.client?.app?.log?.({
          body: { service: "magpie-pet", level: "warn", message },
        });
      } catch {
        // ignore logging failure
      }
    });

  return {};
};

export default MagpiePetPlugin;
