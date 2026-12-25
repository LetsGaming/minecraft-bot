/**
 * The wizard's first step: the guilds to choose from (scoped) and, for
 * sysadmins, the server list.
 */
import { computed, ref, shallowRef, toValue, type Ref } from "vue";
import { errorMessage } from "../utils/errorMessage";
import { useGuilds } from "./useGuilds";
import { useMyGuilds } from "./useMyGuilds";
import { fetchServerNames } from "./useSchemaRefs";

export function useGuildChoices(
  getSysadmin: () => boolean,
  getInitialGuildId: () => string,
  guildId: Ref<string>,
  seedFromExisting: () => Promise<boolean>,
) {
  const knownGuilds = useGuilds();
  const myGuilds = useMyGuilds();
  const guilds = computed(() => [...knownGuilds.guilds.value].sort((a, b) => a.name.localeCompare(b.name)));
  const configuredGuildIds = computed(() => myGuilds.guilds.value.filter((g) => g.configured).map((g) => g.id));
  const configuredServers = ref<string[]>([]);
  const loadingGuilds = ref(false);
  const guildError = ref("");
  /** The failure behind `guildError`, so the wizard can tell a bad token from an outage. */
  const guildFailure = shallowRef<unknown>(null);

  async function loadGuilds(): Promise<void> {
    loadingGuilds.value = true;
    guildError.value = "";
    guildFailure.value = null;
    try {
      await Promise.all([knownGuilds.load(true), myGuilds.load(true)]);
      const failed = knownGuilds.error.value ? knownGuilds : myGuilds.error.value ? myGuilds : null;
      if (failed) throw failed.cause.value ?? new Error(failed.error.value);
      // The server picker (and thus the server list) is sysadmin-only;
      // guild managers get no information about the Minecraft servers.
      if (toValue(getSysadmin)) {
        configuredServers.value = await fetchServerNames();
      } else {
        configuredServers.value = [];
      }
      // Editing an existing guild: preselect it and seed from its block.
      const initial = toValue(getInitialGuildId);
      if (initial && guilds.value.some((g) => g.id === initial)) {
        guildId.value = initial;
        await seedFromExisting();
      }
    } catch (err) {
      guildError.value = errorMessage(err);
      guildFailure.value = err;
    } finally {
      loadingGuilds.value = false;
    }
  }

  return { guilds, configuredGuildIds, configuredServers, loadingGuilds, guildError, guildFailure, loadGuilds };
}
