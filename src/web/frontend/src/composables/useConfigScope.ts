// What the config editor's fields resolve ids against: server names at the top
// level, and each guild entry's own channels and roles.
import { provide } from "vue";
import { useSchemaRefs, SchemaRefsKey, MapKeyLabelKey, SchemaScopeKey } from "./useSchemaRefs";
import { useGuilds } from "./useGuilds";

export function useConfigScope() {
  // Server options so ID fields (defaultServer, allowedServers, a feature's
  // `server` scope) render as name dropdowns. Channels and roles are guild
  // scoped, so the top level has none.
  const refsApi = useSchemaRefs();
  const { guildName, load: loadGuildNames } = useGuilds();
  provide(SchemaRefsKey, refsApi.globalScope);
  // The `guilds` map's entries are named from the source the Guilds page uses.
  provide(MapKeyLabelKey, (mapName: string, key: string) => (mapName === "guilds" ? guildName(key) : undefined));
  // Each guild entry gets its own channels and roles, the same scope the
  // single-guild dialog uses, so a picker in one guild only offers its own.
  provide(SchemaScopeKey, (mapName: string, key: string) =>
    mapName === "guilds" ? refsApi.scopeForGuild(key) : undefined,
  );
  return { refsApi, guildName, loadGuildNames };
}
