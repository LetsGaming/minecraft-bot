import {
  EmbedBuilder,
  type APIEmbedField,
} from "discord.js";
import type {
  EmbedOptions,
  EmbedWithThumbnailOptions,
  EmbedStyleOptions,
  ErrorContent,
} from "@mcbot/core/types/index.js";
import { playerAvatarUrl } from "../mcHeads.js";
import { formatLastSeen } from "../discordTime.js";
import { EmbedColor, embedColorFor } from "./embedColors.js";
import { CATEGORY_STYLE, EmbedCategory } from "@mcbot/schema/embedCategories.js";
import { statusCircle } from "./serverStateDisplay.js";
import { statusEmbedColor } from "@mcbot/schema/status.js";
import { t } from "@mcbot/core/utils/i18n.js";

/** Discord's hard limits; a message over any of them is rejected outright. */
export const EMBED_LIMITS = {
  title: 256,
  description: 4096,
  fields: 25,
  fieldName: 256,
  fieldValue: 1024,
  footer: 2048,
  total: 6000,
} as const;

const ELLIPSIS = "…";

/** Cuts `text` to at most `max` characters, marking the cut. */
export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return text.slice(0, Math.max(0, max - ELLIPSIS.length)) + ELLIPSIS;
}

/** True when the text already opens with an emoji, so an icon is not stacked on it. */
function startsWithEmoji(text: string): boolean {
  return /^\p{Extended_Pictographic}/u.test(text);
}

/** The colour of an embed that names none: its server state, else its category. */
function defaultColor(state: EmbedOptions["state"], category: EmbedOptions["category"]) {
  if (state) return statusEmbedColor(state);
  return category ? embedColorFor(category) : EmbedColor.Info;
}

/** The title behind the state circle or category icon, unless it opens with an emoji. */
function titleWithIcon(
  title: string,
  state: EmbedOptions["state"],
  category: EmbedOptions["category"],
): string {
  const icon = state ? statusCircle(state) : category ? CATEGORY_STYLE[category].icon : "";
  return icon && !startsWithEmoji(title) ? `${icon} ${title}` : title;
}

/** `true` stamps now, a date or epoch value stamps that moment. */
function applyTimestamp(embed: EmbedBuilder, timestamp: EmbedOptions["timestamp"]): void {
  if (timestamp === true) {
    embed.setTimestamp();
  } else if (
    timestamp instanceof Date ||
    typeof timestamp === "number" ||
    typeof timestamp === "string"
  ) {
    embed.setTimestamp(
      timestamp instanceof Date ? timestamp : new Date(timestamp),
    );
  }
}

/**
 * Creates an embed. Titles and descriptions are cut to Discord's limits so a
 * long server name or list can never make the whole reply fail. A `state`
 * puts the server-state circle in front of the title and colours the embed.
 */
export function createEmbed({
  title,
  description,
  color,
  footer,
  timestamp = false,
  author,
  state,
  category,
}: EmbedOptions): EmbedBuilder {
  const embed = new EmbedBuilder().setColor(color ?? defaultColor(state, category));

  if (title) embed.setTitle(truncate(titleWithIcon(title, state, category), EMBED_LIMITS.title));
  if (description) embed.setDescription(truncate(description, EMBED_LIMITS.description));
  if (footer?.text) embed.setFooter({ ...footer, text: truncate(footer.text, EMBED_LIMITS.footer) });
  if (author) embed.setAuthor(author);
  applyTimestamp(embed, timestamp);

  return embed;
}

/** Problem, then recovery, as one or two lines. */
export function errorText(content: string | ErrorContent): string {
  if (typeof content === "string") return content;
  return content.recovery ? `${content.problem}\n${content.recovery}` : content.problem;
}

/**
 * Red embed for a failure: the problem, then what to do about it. Send it
 * through `replyError`, which keeps it visible only to the invoker.
 */
export function createErrorEmbed(content: string | ErrorContent): EmbedBuilder {
  const title = typeof content === "string" ? undefined : content.title;
  return createEmbed({
    title: title ?? t("embed.errorTitle"),
    description: errorText(content),
    category: EmbedCategory.Error,
    color: EmbedColor.Error,
  });
}

/** Green embed for something that is done. No title unless one is given. */
export function createSuccessEmbed(
  message: string,
  { title, footer, timestamp = false }: EmbedStyleOptions = {},
): EmbedBuilder {
  return createEmbed({
    title,
    description: message,
    color: EmbedColor.Success,
    footer,
    timestamp,
  });
}

/** Blue embed for a neutral answer. No title unless one is given. */
export function createInfoEmbed(
  message: string,
  { title, footer, timestamp = false }: EmbedStyleOptions = {},
): EmbedBuilder {
  return createEmbed({
    title,
    description: message,
    color: EmbedColor.Info,
    footer,
    timestamp,
  });
}

/**
 * Blue embed for a job that is still running. The start time is a Discord
 * timestamp, so the elapsed time keeps counting in every client without edits.
 */
export function createProgressEmbed({
  title,
  description,
  startedAt = Date.now(),
}: {
  title: string;
  description?: string;
  startedAt?: number;
}): EmbedBuilder {
  const started = t("progress.started", { time: formatLastSeen(startedAt) });
  return createEmbed({
    title,
    description: description ? `${description}\n${started}` : started,
    color: EmbedColor.Info,
  });
}

/**
 * Embed with thumbnail image.
 */
export function createEmbedWithThumbnail({
  thumbnail,
  ...options
}: EmbedWithThumbnailOptions): EmbedBuilder {
  const embed = createEmbed(options);
  if (thumbnail) embed.setThumbnail(thumbnail);
  return embed;
}

/**
 * An embed headed by the player's avatar: as the author icon, or as the
 * thumbnail with `asThumbnail`.
 */
export function createPlayerEmbed(
  player: string,
  { asThumbnail = false, ...options }: Omit<EmbedOptions, "author"> & { asThumbnail?: boolean },
): EmbedBuilder {
  const head = playerAvatarUrl(player);
  if (asThumbnail) {
    return createEmbedWithThumbnail({
      ...options,
      thumbnail: head,
    });
  }
  return createEmbed({
    ...options,
    author: {
      name: player,
      iconURL: head,
    },
  });
}

// ── Limit-aware paging ───────────────────────────────────────────────────────

/**
 * Packs lines into chunks of at most `maxChars` characters (joined with a
 * newline), for field values or descriptions. A single line longer than
 * the limit is cut rather than dropped.
 */
export function chunkLines(
  lines: readonly string[],
  maxChars: number = EMBED_LIMITS.fieldValue,
): string[] {
  const chunks: string[] = [];
  let current = "";
  for (const raw of lines) {
    const line = truncate(raw, maxChars);
    const next = current === "" ? line : `${current}\n${line}`;
    if (next.length > maxChars) {
      chunks.push(current);
      current = line;
    } else {
      current = next;
    }
  }
  if (current !== "") chunks.push(current);
  return chunks;
}

/**
 * Splits fields into pages that each fit one embed: at most `maxFields`
 * (and never more than 25) fields, and a character total that stays under
 * 6000 together with the embed's own title, description and footer
 * (`reserved`). Names and values are cut to their limits first. Always
 * returns at least one page.
 */
export function paginateFields(
  fields: readonly APIEmbedField[],
  { maxFields = EMBED_LIMITS.fields, reserved = 0 }: { maxFields?: number; reserved?: number } = {},
): APIEmbedField[][] {
  const perPage = Math.min(maxFields, EMBED_LIMITS.fields);
  const budget = EMBED_LIMITS.total - reserved;
  const pages: APIEmbedField[][] = [];
  let page: APIEmbedField[] = [];
  let used = 0;

  for (const field of fields) {
    const safe: APIEmbedField = {
      ...field,
      name: truncate(field.name, EMBED_LIMITS.fieldName),
      value: truncate(field.value, EMBED_LIMITS.fieldValue),
    };
    const size = safe.name.length + safe.value.length;
    if (page.length > 0 && (page.length >= perPage || used + size > budget)) {
      pages.push(page);
      page = [];
      used = 0;
    }
    page.push(safe);
    used += size;
  }
  if (page.length > 0 || pages.length === 0) pages.push(page);
  return pages;
}

/** Characters an embed spends outside its fields, for `paginateFields`. */
export function reservedLength(parts: {
  title?: string;
  description?: string;
  footer?: string;
}): number {
  return (parts.title?.length ?? 0) + (parts.description?.length ?? 0) + (parts.footer?.length ?? 0);
}

export {
  PAGINATION_TIMEOUT_MS,
  pageFooter,
  createPaginationButtons,
  handlePagination,
} from "./pager.js";
