/** The picked guild's channels and assignable roles. */
import { ref, shallowRef, type Ref } from "vue";
import { apiGet } from "../api";
import type { SetupChannel, SetupRole } from "../api";
import { errorMessage } from "../utils/errorMessage";
import { latest } from "./useLoader";

export function useGuildChannels(guildId: Ref<string>) {
  const channels = ref<SetupChannel[]>([]);
  const roles = ref<SetupRole[]>([]);
  const channelsForGuild = ref("");
  const loadingChannels = ref(false);
  const channelError = ref("");
  const channelFailure = shallowRef<unknown>(null);
  const channelLoads = latest();

  /**
   * The guild picked at the time of the call owns the answer: a response that
   * arrives after the pick changed is dropped, so one guild's channel ids are
   * never cached as another's.
   */
  async function loadChannelsRoles(): Promise<void> {
    const id = guildId.value;
    if (channelsForGuild.value === id && channels.value.length) return;
    const isCurrent = channelLoads.begin();
    loadingChannels.value = true;
    channelError.value = "";
    channelFailure.value = null;
    try {
      const [ch, rl] = await Promise.all([
        apiGet<{ channels: SetupChannel[] }>(`/api/setup/guilds/${encodeURIComponent(id)}/channels`),
        apiGet<{ roles: SetupRole[] }>(`/api/setup/guilds/${encodeURIComponent(id)}/roles`),
      ]);
      if (!isCurrent() || guildId.value !== id) return;
      channels.value = ch.channels;
      roles.value = rl.roles.filter((r) => r.assignable);
      channelsForGuild.value = id;
    } catch (err) {
      if (!isCurrent()) return;
      channelError.value = errorMessage(err);
      channelFailure.value = err;
    } finally {
      if (isCurrent()) loadingChannels.value = false;
    }
  }

  return { channels, roles, channelsForGuild, loadingChannels, channelError, channelFailure, loadChannelsRoles };
}
