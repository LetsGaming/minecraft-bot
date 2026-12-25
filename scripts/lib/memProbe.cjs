// Preloaded into a measured process (node -r). Answers a "mem" message over IPC with the
// process's own memory figures, so the measurement does not depend on an OS-specific tool.
if (process.send) {
  process.on("message", (message) => {
    if (message !== "mem") return;
    const usage = process.memoryUsage();
    process.send({
      rss: usage.rss,
      heapUsed: usage.heapUsed,
      // maxRSS is in kilobytes on every platform libuv supports.
      peakRss: process.resourceUsage().maxRSS * 1024,
    });
  });
}
