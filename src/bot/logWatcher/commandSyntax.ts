/** How an in-game command is written: its chat line pattern, usage string and arguments. */
import { chatLineRegex } from "./watchers/log/chatLine.js";
import type { InGameCommandInfo } from "@mcbot/core/types/index.js";

// Args are single tokens, except that the LAST arg may be declared
// greedy by suffixing its name with "..." (e.g. args: ["message..."]) or
// optional by suffixing it with "?" (e.g. args: ["category?"]). A greedy
// arg captures the rest of the chat line, which is what free-text
// commands like `!report <message...>` need; an optional arg may simply
// be omitted. Either anywhere but last would make parsing ambiguous, so
// that's a definition error.
function assertOnlyLastArgIsSpecial(name: string, args: string[]): void {
  args.forEach((arg, i) => {
    if (
      (arg.endsWith("...") || arg.endsWith("?")) &&
      i !== args.length - 1
    ) {
      throw new Error(
        `defineCommand(!${name}): arg "${arg}" (greedy/optional) must be the last argument`,
      );
    }
  });
}

function argPattern(arg: string, isLast: boolean): string {
  if (!isLast) return "\\s+(\\S+)";
  if (arg.endsWith("...")) return "\\s+(.+?)\\s*$";
  if (arg.endsWith("?")) return "(?:\\s+(\\S+))?";
  return "\\s+(\\S+)";
}

export function commandRegex(
  name: string,
  aliases: string[],
  args: string[],
): RegExp {
  const allNames = [name, ...aliases].map((n) => n.replace(/^!/, ""));
  const escapedNames = allNames.map((n) =>
    n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
  );
  const namePattern = escapedNames.join("|");

  assertOnlyLastArgIsSpecial(name, args);
  const argsPattern = args
    .map((arg, i) => argPattern(arg, i === args.length - 1))
    .join("");

  // Anchored speaker prefix: the name is the server's own `<name>` wrapper,
  // never a `]: <name>` a player typed later in the message.
  return chatLineRegex(` !(${namePattern})${argsPattern}`);
}

export function describeCommand(
  name: string,
  args: string[],
  description: string | undefined,
): InGameCommandInfo {
  return {
    command:
      args.length > 0
        ? `!${name} ${args
            .map((a) =>
              a.endsWith("?") ? `[${a.slice(0, -1)}]` : `<${a}>`,
            )
            .join(" ")}`
        : `!${name}`,
    description: description || `No description for !${name}`,
  };
}

/** The captured arguments by name. */
export function parseCommandArgs(
  args: string[],
  match: RegExpExecArray,
): Record<string, string | undefined> {
  const parsed: Record<string, string | undefined> = {};
  for (let i = 0; i < args.length; i++) {
    // Greedy args are declared as "name...", optional ones as
    // "name?"; handlers read the plain "name" either way. Optional
    // args that were omitted stay undefined.
    parsed[args[i]!.replace(/(\.\.\.|\?)$/, "")] = match[i + 3];
  }
  return parsed;
}
