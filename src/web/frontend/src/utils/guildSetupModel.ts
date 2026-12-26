/**
 * The features the setup wizard offers, the model it edits, and the two
 * directions between that model and a guild's config block.
 */
import { FEATURE_ICON, featureHint, featureLabel } from "./guildFeatures";
import { isRecord } from "./isRecord";
import { DEFAULT_NOTIFICATION_EVENTS, type GuildFeatureKey } from "@mcbot/schema";

export type FeatureInput =
  | "channel"
  | "channel+webhook"
  | "channel+interval"
  | "channel+admin"
  | "enabled"
  | "role";

export interface FeatureDesc {
  key: GuildFeatureKey;
  label: string;
  icon: string;
  input: FeatureInput;
  hint: string;
}

const feature = (key: GuildFeatureKey, input: FeatureInput): FeatureDesc => ({
  key,
  input,
  icon: FEATURE_ICON[key],
  label: featureLabel(key),
  hint: featureHint(key),
});

// Declarative feature set; order is the display order. Each maps to a
// key in the guild config block. `server` is intentionally never asked
// per-feature: an unset server inherits the guild's defaultServer (see
// schema), which keeps this flow simple.
export const FEATURES: FeatureDesc[] = [
  feature("notifications", "channel"),
  feature("chatBridge", "channel+webhook"),
  feature("leaderboard", "channel+interval"),
  feature("statusEmbed", "enabled"),
  feature("downtimeAlerts", "channel"),
  feature("tpsAlerts", "channel"),
  feature("reports", "channel"),
  feature("console", "channel"),
  feature("channelPurge", "channel"),
  feature("whitelistApplications", "channel+admin"),
  feature("linkedRole", "role"),
];

export interface FeatureModel {
  enabled: boolean;
  channelId: string | null;
  adminChannelId: string | null;
  roleId: string | null;
  useWebhook: boolean;
  interval: string;
  /**
   * The existing value has a shape the wizard cannot express (several chat
   * bridges, for example). It is written back untouched while the feature
   * stays on, and edited in the Config view instead.
   */
  preserved: boolean;
  /** Was the feature on in the block the wizard started from? */
  wasEnabled: boolean;
  /** How this guild is named on relayed messages (chat bridge only). */
  bridgeLabel: string;
  /** The bridge's relay group, shown but never edited here: only a bot admin sets it. */
  relayGroup: string | null;
}

export function blankModel(): Record<string, FeatureModel> {
  const m: Record<string, FeatureModel> = {};
  for (const f of FEATURES) {
    m[f.key] = {
      enabled: false,
      channelId: null,
      adminChannelId: null,
      roleId: null,
      useWebhook: true,
      interval: "weekly",
      preserved: false,
      wasEnabled: false,
      bridgeLabel: "",
      relayGroup: null,
    };
  }
  return m;
}

function readRecord(m: FeatureModel, val: Record<string, unknown>): void {
  m.channelId = typeof val.channelId === "string" ? val.channelId : null;
  if (typeof val.adminChannelId === "string") m.adminChannelId = val.adminChannelId;
  if (typeof val.useWebhook === "boolean") m.useWebhook = val.useWebhook;
  if (typeof val.interval === "string") m.interval = val.interval;
  if (typeof val.relayGroup === "string") m.relayGroup = val.relayGroup;
}

function seedFeature(m: FeatureModel, key: GuildFeatureKey, val: unknown): void {
  if (key === "linkedRole") {
    m.enabled = true;
    m.roleId = typeof val === "string" ? val : "";
  } else if (key === "statusEmbed") {
    m.enabled = isRecord(val) && val.enabled === true;
  } else if (Array.isArray(val)) {
    m.enabled = true;
    m.preserved = true;
  } else if (isRecord(val)) {
    m.enabled = true;
    readRecord(m, val);
  }
}

/** Fill a feature model from an existing guild block so re-running edits rather than blanks. */
export function seedModel(block: Record<string, unknown>): Record<string, FeatureModel> {
  const model = blankModel();
  for (const f of FEATURES) {
    const val = block[f.key];
    if (val === undefined || val === null) continue;
    const m = model[f.key]!;
    seedFeature(m, f.key, val);
    if (f.key === "chatBridge" && typeof block.bridgeLabel === "string") m.bridgeLabel = block.bridgeLabel;
    m.wasEnabled = m.enabled;
  }
  return model;
}

/** What an enabled feature writes under its key, on top of what the block already holds there. */
function enabledValue(f: FeatureDesc, m: FeatureModel, prior: Record<string, unknown>): unknown {
  if (f.key === "linkedRole") return m.roleId;
  if (f.key === "statusEmbed") return { ...prior, enabled: true };
  const withChannel = { ...prior, channelId: m.channelId };
  if (f.input === "channel+webhook") return { ...withChannel, useWebhook: m.useWebhook };
  if (f.input === "channel+interval") return { ...withChannel, interval: m.interval };
  if (f.input === "channel+admin") return { ...withChannel, adminChannelId: m.adminChannelId };
  // Without `events` the dispatcher delivers nothing, so a new block gets
  // the default set (the same six the template and docs document) and an
  // existing selection is kept.
  if (f.key === "notifications") return { ...withChannel, events: prior.events ?? [...DEFAULT_NOTIFICATION_EVENTS] };
  return withChannel;
}

function switchOff(block: Record<string, unknown>, key: GuildFeatureKey, prior: unknown): void {
  if (key === "statusEmbed" && isRecord(prior)) block.statusEmbed = { ...prior, enabled: false };
  else delete block[key];
}

function applyFeature(block: Record<string, unknown>, f: FeatureDesc, m: FeatureModel, prior: unknown): void {
  if (!m.enabled) {
    if (m.wasEnabled) switchOff(block, f.key, prior);
    return;
  }
  if (m.preserved) return;
  block[f.key] = enabledValue(f, m, isRecord(prior) ? prior : {});
  if (f.input === "channel+webhook") {
    const label = m.bridgeLabel.trim();
    if (label) block.bridgeLabel = label;
    else delete block.bridgeLabel;
  }
}

/**
 * The guild block to write: the existing block with the wizard's decisions
 * merged in. Every sub-key the wizard does not ask about (`server`,
 * `mentionRole`, `postTime`, `events`, ...) survives, and a feature the user
 * did not touch is left exactly as it was.
 */
export function buildGuildBlock(
  existing: Record<string, unknown>,
  model: Record<string, FeatureModel>,
  defaultServer: string | null,
): Record<string, unknown> {
  const block: Record<string, unknown> = { ...existing };

  if (defaultServer) block.defaultServer = defaultServer;
  else delete block.defaultServer;

  for (const f of FEATURES) applyFeature(block, f, model[f.key]!, existing[f.key]);
  return block;
}
