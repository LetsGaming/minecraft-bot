// What the setup wizard reads from one enabled feature: whether its targets are
// picked, and its review line.
import type { FeatureDesc, FeatureModel } from "../composables/useGuildSetup";
import { t } from "../i18n";

export function hasTargets(f: FeatureDesc, m: FeatureModel): boolean {
  if (f.input === "enabled") return true;
  if (f.input === "role") return !!m.roleId;
  if (f.input === "channel+admin") return !!m.channelId && !!m.adminChannelId;
  return !!m.channelId;
}

export interface ReviewNames {
  channelName: (id: string) => string;
  roleName: (id: string) => string | undefined;
  intervalLabel: (value: string) => string | undefined;
}

function channelReview(f: FeatureDesc, m: FeatureModel, names: ReviewNames): string {
  const channel = `#${names.channelName(m.channelId ?? "")}`;
  if (f.input === "channel+webhook") return m.useWebhook ? t("wizard.reviewWebhook", { channel }) : channel;
  if (f.input === "channel+interval") {
    const interval = names.intervalLabel(m.interval) ?? m.interval;
    return t("wizard.reviewInterval", { channel, interval });
  }
  if (f.input === "channel+admin") {
    return t("wizard.reviewAdmin", { channel, admin: `#${names.channelName(m.adminChannelId ?? "")}` });
  }
  return channel;
}

export function featureReview(f: FeatureDesc, m: FeatureModel, names: ReviewNames): string {
  if (f.input === "enabled") return t("wizard.reviewOn");
  if (f.input === "role") return names.roleName(m.roleId ?? "") ?? m.roleId ?? "";
  return channelReview(f, m, names);
}
