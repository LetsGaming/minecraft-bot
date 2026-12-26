import { ref } from "vue";
import { useGuildChoices } from "./useGuildChoices";
import { useGuildSeed } from "./useGuildSeed";
import { useGuildChannels } from "./useGuildChannels";
import { useGuildWrite } from "./useGuildWrite";

export {
  buildGuildBlock,
  FEATURES,
  seedModel,
  type FeatureDesc,
  type FeatureInput,
  type FeatureModel,
} from "../utils/guildSetupModel";

/**
 * All of the setup wizard's data + mutation logic: loading the guild list
 * (scoped) and, for sysadmins, the server list; seeding the feature model
 * from an existing guild block so re-running edits rather than blanks;
 * loading a guild's channels + assignable roles; and writing just this
 * guild's block back through the scoped endpoint, guarded by the hash that
 * came with the seed read. The component keeps step navigation and
 * presentation.
 *
 * `getSysadmin` / `getInitialGuildId` are passed as getters so the
 * composable stays reactive to the component's props.
 */
export function useGuildSetup(
  getSysadmin: () => boolean,
  getInitialGuildId: () => string,
) {
  const guildId = ref("");
  const seed = useGuildSeed(guildId);
  const { clearSeed, seedFromExisting, defaultServer, model, existingGuildBlock } = seed;
  const { seeding, seedError, seeded, conflicted } = seed;
  const choices = useGuildChoices(getSysadmin, getInitialGuildId, guildId, seedFromExisting);
  const { guilds, configuredGuildIds, configuredServers, loadingGuilds, guildError, guildFailure, loadGuilds } = choices;
  const channelStep = useGuildChannels(guildId);
  const { writing, writeError, canWrite, write } = useGuildWrite(guildId, guilds, seed);

  function reset(): void {
    guildId.value = "";
    clearSeed();
    writeError.value = "";
    channelStep.channelsForGuild.value = "";
    void loadGuilds();
  }

  /** The guild picker changed: drop the old guild's state and read the new one. */
  async function onGuildPicked(): Promise<void> {
    clearSeed();
    if (!guildId.value) return;
    await seedFromExisting();
  }

  /** Re-read the guild after a conflict, discarding the wizard's choices. */
  async function reloadLatest(): Promise<boolean> {
    writeError.value = "";
    conflicted.value = false;
    return seedFromExisting();
  }

  return {
    guilds, configuredGuildIds, configuredServers, guildId, defaultServer,
    model, existingGuildBlock,
    loadingGuilds, guildError, guildFailure,
    writing, writeError,
    seeding, seedError, seeded, canWrite, conflicted,
    ...channelStep,
    reset, loadGuilds, onGuildPicked, seedFromExisting, reloadLatest, write,
  };
}
