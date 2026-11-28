import { t } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import type React from "react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useWebPushFailure } from "../../hooks/useWebPushFailure";
import { APP_VERSION } from "../../lib/appVersion";
import ircClient from "../../lib/ircClient";
import { openExternalUrl } from "../../lib/openUrl";
import { isTauri } from "../../lib/platformUtils";
import { settingsRegistry } from "../../lib/settings";
import type { SettingDefinition, SettingValue } from "../../lib/settings/types";
import useStore, {
  type GlobalSettings,
  loadSavedServers,
  serverSupportsMetadata,
} from "../../store";
import { useAppUpdate } from "../../store/appUpdate";
import type { SettingsSection } from "../../store/types";
import AvatarUpload from "../ui/AvatarUpload";
import InvitationsPanel from "../ui/InvitationsPanel";
import PersistenceSettingsPanel from "../ui/PersistenceSettingsPanel";
import { ProfileBanner } from "../ui/ProfileBanner";
import { PageShell } from "../ui/page/PageShell";
import { SettingGroup, SettingRow, Switch } from "../ui/page/SettingRow";
import { SettingField, TextDraftInput } from "../ui/settings/SettingRenderer";
import { WebPushFailureLine } from "../ui/settings/WebPushFailureLine";
import { TextInput } from "../ui/TextInput";
import type { PageProps } from "./PageHost";
import { getSettingsSections } from "./pageSections";

const METADATA_KEYS: Record<string, string> = {
  "profile.displayName": "display-name",
  "profile.avatar": "avatar",
  "profile.homepage": "homepage",
  "profile.status": "status",
  "profile.color": "color",
  "profile.bot": "bot",
  "profile.pronouns": "pronouns",
};

// These rows go to the server as NICK, SETNAME and METADATA, so we keep each edit as a draft until the server answers.
const DRAFT_PROFILE_IDS = [
  "profile.nickname",
  "profile.realname",
  ...Object.keys(METADATA_KEYS),
];

const LOCALES: Array<[string, string]> = [
  ["en", "English"],
  ["es", "Español"],
  ["fr", "Français"],
  ["zh", "中文 (简体)"],
  ["zh-TW", "中文 (繁體)"],
  ["pt", "Português"],
  ["de", "Deutsch"],
  ["it", "Italiano"],
  ["ro", "Română"],
  ["ru", "Русский"],
  ["fi", "Suomi"],
  ["ja", "日本語"],
  ["pl", "Polski"],
  ["nl", "Nederlands"],
  ["ko", "한국어"],
  ["tr", "Türkçe"],
  ["uk", "Українська"],
  ["sv", "Svenska"],
  ["cs", "Čeština"],
];

const changeLocale = (next: string) => {
  localStorage.setItem("locale", next);
  const url = new URL(window.location.href);
  if (url.searchParams.has("lang")) {
    url.searchParams.set("lang", next);
    window.location.href = url.toString();
  } else {
    window.location.reload();
  }
};

const subcategoryLabel = (name: string): string => {
  const labels: Record<string, string> = {
    Identity: t`Identity`,
    Appearance: t`Appearance`,
    Social: t`Social`,
    "Status Messages": t`Status Messages`,
    Alerts: t`Alerts`,
    Audio: t`Audio`,
    Mentions: t`Mentions`,
    Chat: t`Chat`,
    Events: t`Events`,
    Input: t`Input`,
    Privacy: t`Privacy`,
    History: t`History`,
    Backup: t`Backup`,
    Updates: t`Updates`,
    Devices: t`Devices`,
    "Audio Processing": t`Audio Processing`,
  };
  return labels[name] ?? name;
};

const groupBySubcategory = (
  settings: SettingDefinition[],
): Array<[string | undefined, SettingDefinition[]]> => {
  const groups = new Map<string | undefined, SettingDefinition[]>();
  for (const setting of settings) {
    groups.set(setting.subcategory, [
      ...(groups.get(setting.subcategory) ?? []),
      setting,
    ]);
  }
  return [...groups];
};

const PROFILE_SAVE_DELAY_MS = 600;

// Profile drafts and oper fields belong to one server, so we remount the
// content when the selected server changes and keep only the section.
const SettingsPage: React.FC<PageProps<"settings">> = ({ page }) => {
  const selectedServerId = useStore((s) => s.ui.selectedServerId);
  const [activeSection, setActiveSection] = useState<SettingsSection>(
    page.section ?? "profile",
  );
  useEffect(() => {
    setActiveSection(page.section ?? "profile");
  }, [page.section]);
  return (
    <SettingsContent
      key={selectedServerId ?? ""}
      page={page}
      activeSection={activeSection}
      setActiveSection={setActiveSection}
    />
  );
};

const SettingsContent: React.FC<
  PageProps<"settings"> & {
    activeSection: SettingsSection;
    setActiveSection: (section: SettingsSection) => void;
  }
> = ({ page, activeSection, setActiveSection }) => {
  const {
    servers,
    ui,
    sendRaw,
    setName,
    changeNick,
    updateServer,
    globalSettings,
    updateGlobalSettings,
    openPage,
    openProfile,
    currentUser: storeCurrentUser,
  } = useStore();

  const { i18n } = useLingui();
  const [profileDraft, setProfileDraft] = useState<Record<string, string>>({});
  const [refusedProfile, setRefusedProfile] = useState<Record<string, string>>(
    {},
  );
  // Profile fields go to the server, so we send them shortly after the last
  // change and once more when the page closes with one still pending.
  const profileSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sentProfileRef = useRef<Record<string, string>>({});
  useEffect(
    () => () => {
      if (!profileSaveTimer.current) return;
      clearTimeout(profileSaveTimer.current);
      saveProfileRef.current();
    },
    [],
  );

  const currentServer = servers.find((s) => s.id === ui.selectedServerId);
  const serverConfig = loadSavedServers().find(
    (s) => s.id === ui.selectedServerId,
  );
  const [operName, setOperName] = useState(serverConfig?.operUsername ?? "");
  const [operPassword, setOperPassword] = useState("");
  const [operOnConnect, setOperOnConnect] = useState(
    serverConfig?.operOnConnect ?? false,
  );

  const ircCurrentUser = currentServer
    ? ircClient.getCurrentUser(currentServer.id)
    : null;
  const currentUser =
    currentServer && ircCurrentUser
      ? (currentServer.channels
          .flatMap((channel) => channel.users)
          .find((u) => u.username === ircCurrentUser.username) ??
        (storeCurrentUser?.username === ircCurrentUser.username
          ? storeCurrentUser
          : ircCurrentUser))
      : null;
  const supportsMetadata = currentServer
    ? serverSupportsMetadata(currentServer.id)
    : false;

  const globalValues: Record<string, SettingValue | undefined> = {
    ...globalSettings,
  };
  const globalValue = (setting: SettingDefinition): SettingValue =>
    globalValues[setting.key] ?? setting.defaultValue;
  const setGlobal = (key: string, value: SettingValue) =>
    updateGlobalSettings({ [key]: value } as Partial<GlobalSettings>);

  const current: Record<string, string> = {
    "profile.nickname": currentUser?.username ?? "",
    "profile.realname": currentUser?.realname ?? "",
  };
  for (const [id, key] of Object.entries(METADATA_KEYS)) {
    current[id] = currentUser?.metadata?.[key]?.value ?? "";
  }
  const profileValue = (id: string) => profileDraft[id] ?? current[id] ?? "";
  const setProfileField = (id: string, value: SettingValue) => {
    setProfileDraft((draft) => ({ ...draft, [id]: String(value) }));
    setRefusedProfile(({ [id]: _refused, ...rest }) => rest);
    if (profileSaveTimer.current) clearTimeout(profileSaveTimer.current);
    profileSaveTimer.current = setTimeout(() => {
      profileSaveTimer.current = null;
      saveProfileRef.current();
    }, PROFILE_SAVE_DELAY_MS);
  };

  // We keep a sent draft on screen until the server echoes it back, and we never send the same value twice.
  const saveProfile = () => {
    if (!currentServer) return;
    for (const [id, value] of Object.entries(profileDraft)) {
      if (value === current[id] || value === sentProfileRef.current[id])
        continue;
      if (
        id === "profile.nickname" &&
        !settingsRegistry.validate(id, value).valid
      )
        continue;
      sentProfileRef.current[id] = value;
      if (id === "profile.nickname") {
        if (value) changeNick(currentServer.id, value);
      } else if (id === "profile.realname") {
        if (value) setName(currentServer.id, value);
      } else if (supportsMetadata) {
        const key = METADATA_KEYS[id];
        // We send a bare SET for an empty value, since IRCv3 uses that form to delete the key.
        sendRaw(
          currentServer.id,
          value ? `METADATA * SET ${key} :${value}` : `METADATA * SET ${key}`,
        );
      }
    }
  };

  const echoedIds = Object.keys(profileDraft).filter(
    (id) => profileDraft[id] === current[id],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: we prune only when the set of echoed fields changes
  useEffect(() => {
    if (echoedIds.length === 0) return;
    setProfileDraft((draft) =>
      Object.fromEntries(
        Object.entries(draft).filter(([id]) => !echoedIds.includes(id)),
      ),
    );
    for (const id of echoedIds) delete sentProfileRef.current[id];
  }, [echoedIds.join()]);

  const saveProfileRef = useRef(saveProfile);
  saveProfileRef.current = saveProfile;

  const profileDraftRef = useRef(profileDraft);
  profileDraftRef.current = profileDraft;
  // A server reply answers the value we sent, so a newer edit stays in the field and goes out on its own.
  const dropProfileDraft = (id: string) => {
    const sent = sentProfileRef.current[id];
    delete sentProfileRef.current[id];
    if (profileDraftRef.current[id] !== sent) return false;
    setProfileDraft(({ [id]: _dropped, ...rest }) => rest);
    return true;
  };

  // The server keeps our nick when it refuses a new one, so the field goes back to the nick we have.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the page remounts when the selected server changes
  useEffect(() => {
    const serverId = currentServer?.id;
    const onNickError = (event: { serverId: string }) => {
      if (event.serverId === serverId) dropProfileDraft("profile.nickname");
    };
    // The server can shorten a nick it accepts, so the field shows the nick it gave us.
    const onNick = (event: { serverId: string; newNick: string }) => {
      if (
        event.serverId === serverId &&
        event.newNick === ircClient.getCurrentUser(serverId)?.username
      )
        dropProfileDraft("profile.nickname");
    };
    // A refused profile field goes back to the server's value, with the server's reason code under it.
    const onMetadataFail = (event: {
      serverId: string;
      code: string;
      target?: string;
      key?: string;
    }) => {
      if (event.serverId !== serverId) return;
      const target = event.target?.toLowerCase();
      const ownNick = ircClient.getCurrentUser(serverId)?.username;
      if (target && target !== "*" && target !== ownNick?.toLowerCase()) return;
      const pending = Object.keys(METADATA_KEYS).filter(
        (settingId) => sentProfileRef.current[settingId] !== undefined,
      );
      // Some refusals name no key, so we pin them on the one profile field waiting for an answer.
      const id = event.key
        ? pending.find((settingId) => METADATA_KEYS[settingId] === event.key)
        : pending.length === 1
          ? pending[0]
          : undefined;
      if (!id || !dropProfileDraft(id)) return;
      setRefusedProfile((refused) => ({ ...refused, [id]: event.code }));
    };
    ircClient.on("NICK_ERROR", onNickError);
    ircClient.on("NICK", onNick);
    ircClient.on("METADATA_FAIL", onMetadataFail);
    return () => {
      ircClient.deleteHook("NICK_ERROR", onNickError);
      ircClient.deleteHook("NICK", onNick);
      ircClient.deleteHook("METADATA_FAIL", onMetadataFail);
    };
  }, []);

  const refusalText = (id: string) => {
    const msg = refusedProfile[id];
    return msg === undefined ? undefined : t`Save failed: ${msg}`;
  };

  const handleOperUp = () => {
    if (operName.trim() && operPassword.trim() && currentServer) {
      sendRaw(
        currentServer.id,
        `OPER ${operName.trim()} ${operPassword.trim()}`,
      );
    }
  };

  const sections = getSettingsSections();
  const webPushFailure = useWebPushFailure();

  const renderRegistryGroups = (settings: SettingDefinition[]) =>
    groupBySubcategory(settings.filter((setting) => !setting.hidden)).map(
      ([subcategory, group]) => (
        <SettingGroup
          key={subcategory ?? ""}
          title={subcategory && subcategoryLabel(subcategory)}
        >
          {group.map((setting) => (
            <SettingField
              key={setting.id}
              setting={setting}
              value={globalValue(setting)}
              onChange={(value) => setGlobal(setting.key, value)}
              disabled={setting.dependencies?.some(
                ({ settingId, condition }) => {
                  const dependency = settingsRegistry.get(settingId);
                  return dependency && !condition(globalValue(dependency));
                },
              )}
            >
              {setting.id === "notifications.enable" && webPushFailure && (
                <WebPushFailureLine failure={webPushFailure} />
              )}
            </SettingField>
          ))}
        </SettingGroup>
      ),
    );

  const renderProfile = () => {
    const profileSettings = settingsRegistry
      .getByCategory("profile")
      .filter((setting) => supportsMetadata || !(setting.id in METADATA_KEYS));
    return (
      <>
        {currentServer && currentUser && (
          <ProfileBanner
            serverId={currentServer.id}
            nickname={profileValue("profile.nickname")}
            displayName={profileValue("profile.displayName")}
            avatarUrl={profileValue("profile.avatar")}
            color={profileValue("profile.color")}
            status={profileValue("profile.status")}
            actions={
              <button
                type="button"
                onClick={() =>
                  openProfile(currentServer.id, currentUser.username)
                }
                className="h-9 px-3 rounded-lg bg-discord-dark-400 hover:bg-discord-dark-300 text-sm text-discord-text-normal"
              >
                <Trans>View profile</Trans>
              </button>
            }
          />
        )}
        {groupBySubcategory(profileSettings).map(([subcategory, group]) => (
          <SettingGroup
            key={subcategory ?? ""}
            title={subcategory && subcategoryLabel(subcategory)}
          >
            {group.map((setting) =>
              DRAFT_PROFILE_IDS.includes(setting.id) ? (
                <SettingField
                  key={setting.id}
                  setting={setting}
                  value={profileValue(setting.id)}
                  onChange={(value) => setProfileField(setting.id, value)}
                  error={
                    setting.id === "profile.nickname" &&
                    profileDraft[setting.id] !== undefined
                      ? settingsRegistry.validate(
                          setting.id,
                          profileDraft[setting.id],
                        ).error
                      : refusalText(setting.id)
                  }
                >
                  {setting.id === "profile.avatar" &&
                    currentServer?.filehost && (
                      <AvatarUpload
                        currentAvatarUrl={profileValue(setting.id)}
                        onAvatarUrlChange={(url) =>
                          setProfileField(setting.id, url)
                        }
                        serverId={currentServer.id}
                      />
                    )}
                </SettingField>
              ) : (
                <SettingField
                  key={setting.id}
                  setting={setting}
                  value={globalValue(setting)}
                  onChange={(value) => setGlobal(setting.key, value)}
                />
              ),
            )}
          </SettingGroup>
        ))}
        {!supportsMetadata && (
          <SettingGroup>
            <SettingRow
              title={<Trans>Extended profile unavailable</Trans>}
              description={
                <Trans>
                  Use a server with IRCv3 METADATA to set your avatar, display
                  name, and status.
                </Trans>
              }
            />
          </SettingGroup>
        )}
      </>
    );
  };

  const renderPreferences = () => (
    <>
      <SettingGroup>
        <SettingRow
          title={<Trans>Language</Trans>}
          control={
            <select
              className="field-input w-auto min-w-40"
              value={i18n.locale}
              onChange={(e) => changeLocale(e.target.value)}
            >
              {LOCALES.map(([code, name]) => (
                <option key={code} value={code}>
                  {name}
                </option>
              ))}
            </select>
          }
        />
      </SettingGroup>
      {renderRegistryGroups(settingsRegistry.getByCategory("preferences"))}
    </>
  );

  const renderMedia = () => {
    type LevelInfo = { label: string; description: string; warning?: true };
    const LEVELS: LevelInfo[] = [
      { label: t`Off`, description: t`Turn off media previews.` },
      {
        label: t`Safe`,
        description: t`Preview media from your server's trusted file host and your allowed sites only. Make no requests to other services.`,
      },
      {
        label: t`Trusted Sources`,
        description: t`Also preview YouTube, Vimeo, SoundCloud, and similar known services.`,
      },
      {
        label: t`All Content`,
        description: t`Preview all external media. Any URL can trigger a request to an unknown server.`,
        warning: true,
      },
    ];

    const level =
      (globalValues.mediaVisibilityLevel as number | undefined) ?? 1;
    const levelInfo = LEVELS[level as 0 | 1 | 2 | 3];
    const fillPct = (level / 3) * 100;
    const allowedHosts = settingsRegistry.get("media.allowedHosts");

    return (
      <SettingGroup>
        <SettingRow
          id="media.visibilityLevel"
          title={<Trans>Media Previews</Trans>}
          description={
            <Trans>Choose how much external media loads in chat.</Trans>
          }
          control={
            <span
              className={`text-sm font-semibold ${levelInfo.warning ? "text-yellow-400" : "text-discord-primary"}`}
            >
              {levelInfo.label}
            </span>
          }
        >
          <input
            type="range"
            min={0}
            max={3}
            step={1}
            value={level}
            onChange={(e) =>
              setGlobal("mediaVisibilityLevel", Number(e.target.value))
            }
            className="media-level-slider w-full h-2 cursor-pointer appearance-none rounded-full outline-none"
            style={{
              background: `linear-gradient(to right, #5865f2 ${fillPct}%, #3f4147 ${fillPct}%)`,
            }}
          />
          <div className="mt-2 flex justify-between">
            {LEVELS.map((l, i) => (
              <button
                key={l.label}
                type="button"
                onClick={() => setGlobal("mediaVisibilityLevel", i)}
                className={`text-xs leading-tight transition-colors ${
                  i === level
                    ? "font-medium text-discord-text-normal"
                    : "text-discord-text-muted hover:text-discord-text-normal"
                }`}
              >
                {l.label}
              </button>
            ))}
          </div>
          <p
            className={`mt-4 text-sm leading-relaxed ${levelInfo.warning ? "text-yellow-400" : "text-discord-text-muted"}`}
          >
            {levelInfo.warning && (
              <span className="mr-1 font-semibold">
                <Trans>Privacy warning:</Trans>
              </span>
            )}
            {levelInfo.description}
          </p>
        </SettingRow>
        {allowedHosts && (
          <SettingField
            setting={allowedHosts}
            value={globalValue(allowedHosts)}
            onChange={(value) => setGlobal(allowedHosts.key, value)}
          />
        )}
      </SettingGroup>
    );
  };

  const renderAccount = () => {
    if (!currentServer || !serverConfig) {
      return (
        <SettingGroup>
          <SettingRow
            title={
              <Trans>Connect to a server to manage operator settings.</Trans>
            }
          />
        </SettingGroup>
      );
    }

    const supportsTwoFactor =
      currentServer.capabilities?.some((c) =>
        c.startsWith("draft/account-2fa"),
      ) ?? false;

    return (
      <>
        <PersistenceSettingsPanel serverId={currentServer.id} />
        {supportsTwoFactor && (
          <SettingGroup>
            <SettingRow
              title={<Trans>Two-factor authentication</Trans>}
              description={
                <Trans>
                  Add an authenticator app or biometric / security key to
                  require a second factor when logging in.
                </Trans>
              }
              control={
                <button
                  type="button"
                  onClick={() =>
                    openPage({ kind: "twoFactor", serverId: currentServer.id })
                  }
                  className="h-8 px-3 rounded-lg bg-discord-dark-400 hover:bg-discord-dark-300 text-sm text-discord-text-normal whitespace-nowrap"
                >
                  <Trans>Manage two-factor authentication</Trans>
                </button>
              }
            />
          </SettingGroup>
        )}
        <SettingGroup title={<Trans>IRC Operator</Trans>}>
          <SettingRow
            id="account.operName"
            title={<Trans>Oper Name</Trans>}
            description={
              <Trans>
                Authenticate as an IRC Operator for administrative access
              </Trans>
            }
            field={
              <TextDraftInput
                value={operName}
                placeholder={t`Enter oper username`}
                onCommit={(value) => {
                  setOperName(value);
                  updateServer(serverConfig.id, { operUsername: value });
                }}
              />
            }
          />
          <SettingRow
            id="account.operPassword"
            title={<Trans>Oper Password</Trans>}
            field={
              <TextInput
                type="password"
                className="field-input"
                value={operPassword}
                onChange={(e) => setOperPassword(e.target.value)}
                placeholder={t`Enter oper password`}
              />
            }
          />
          <SettingRow
            id="account.operOnConnect"
            title={<Trans>Authenticate on connect</Trans>}
            control={
              <Switch
                checked={operOnConnect}
                label={t`Authenticate on connect`}
                onChange={(value) => {
                  setOperOnConnect(value);
                  updateServer(serverConfig.id, { operOnConnect: value });
                }}
              />
            }
          />
          <SettingRow
            title={<Trans>Authenticate now</Trans>}
            control={
              <button
                type="button"
                onClick={handleOperUp}
                disabled={!operName.trim() || !operPassword.trim()}
                className="h-8 px-3 rounded-lg bg-discord-button-success-default text-sm text-white hover:bg-discord-button-success-hover disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Trans>Authenticate now</Trans>
              </button>
            }
          />
        </SettingGroup>
        {currentUser?.isIrcOp && currentServer.emojiPackUrl && (
          <SettingGroup>
            <SettingRow
              title={<Trans>Custom emoji packs</Trans>}
              description={
                <Trans>
                  Manage the network-wide and channel-scoped emoji packs that
                  this server publishes via draft/EMOJI.
                </Trans>
              }
              control={
                <button
                  type="button"
                  onClick={() =>
                    openPage({ kind: "emojiPacks", serverId: currentServer.id })
                  }
                  className="button-primary h-8 px-3 rounded-lg text-sm whitespace-nowrap"
                >
                  <Trans>Manage packs</Trans>
                </button>
              }
            />
          </SettingGroup>
        )}
      </>
    );
  };

  const renderPrivacy = () => (
    <>
      <SettingGroup>
        <SettingRow
          title={<Trans>Privacy Policy</Trans>}
          description={
            <Trans>
              Learn how we handle your data and protect your privacy.
            </Trans>
          }
          control={
            <button
              type="button"
              onClick={() => {
                if (isTauri()) {
                  openExternalUrl("https://obsidianirc.pages.dev/privacy");
                } else {
                  window.open("/privacy", "_blank");
                }
              }}
              className="h-8 px-3 rounded-lg bg-discord-dark-400 hover:bg-discord-dark-300 text-sm text-discord-text-normal whitespace-nowrap"
            >
              <Trans>View Full Privacy Policy</Trans>
            </button>
          }
        />
      </SettingGroup>
      <SettingGroup title={<Trans>Data Collection</Trans>}>
        <div className="px-4 py-3.5">
          <ul className="flex flex-col gap-2 text-sm text-discord-text-muted">
            <li>
              <strong>
                <Trans>Local Storage:</Trans>
              </strong>{" "}
              <Trans>
                Your messages and settings are stored locally on your device
              </Trans>
            </li>
            <li>
              <strong>
                <Trans>No Central Server:</Trans>
              </strong>{" "}
              <Trans>
                We don't store your IRC communications on our servers
              </Trans>
            </li>
            <li>
              <strong>
                <Trans>IRC Servers:</Trans>
              </strong>{" "}
              <Trans>Only connect to servers you choose</Trans>
            </li>
            <li>
              <strong>
                <Trans>Anonymous Analytics:</Trans>
              </strong>{" "}
              <Trans>Optional crash reports to improve the app</Trans>
            </li>
          </ul>
        </div>
      </SettingGroup>
      <SettingGroup title={<Trans>Contact</Trans>}>
        <SettingRow title={<Trans>Questions about privacy? Contact us:</Trans>}>
          <ul className="flex flex-col gap-2 text-sm text-discord-text-muted">
            <li>
              <strong>
                <Trans>Email:</Trans>
              </strong>{" "}
              <a
                href="mailto:support@obby.world"
                className="text-discord-primary hover:text-discord-text-link"
              >
                support@obby.world
              </a>
            </li>
            <li>
              <strong>
                <Trans>GitHub:</Trans>
              </strong>{" "}
              <a
                href="https://github.com/obbyworld/obby"
                target="_blank"
                rel="noopener noreferrer"
                className="text-discord-primary hover:text-discord-text-link"
              >
                github.com/obbyworld/obby
              </a>
            </li>
          </ul>
        </SettingRow>
      </SettingGroup>
    </>
  );

  const renderSection = (): ReactNode => {
    switch (activeSection) {
      case "profile":
        return renderProfile();
      case "preferences":
        return renderPreferences();
      case "media":
        return renderMedia();
      case "account":
        return renderAccount();
      case "privacy":
        return renderPrivacy();
      case "invitations":
        return <InvitationsPanel serverId={currentServer?.id} />;
      default:
        return renderRegistryGroups(
          settingsRegistry.getByCategory(activeSection),
        );
    }
  };

  return (
    <PageShell
      title={t`Settings`}
      sections={sections}
      activeSection={activeSection}
      onSectionChange={(id) => setActiveSection(id as SettingsSection)}
      startOnSection={!!page.section}
      columns
    >
      {renderSection()}
      <AppVersion className="p-3" />
    </PageShell>
  );
};

/** Which build is running: package version plus the commit it was built from,
 *  and the newer release when the project has one. */
const AppVersion: React.FC<{ className?: string }> = ({ className = "" }) => {
  const checkForReleases = useStore(
    (s) => s.globalSettings.checkForReleases !== false,
  );
  const latest = useAppUpdate((s) => s.latest);
  const openSheet = useAppUpdate((s) => s.openSheet);
  useEffect(() => {
    if (checkForReleases) void useAppUpdate.getState().check();
  }, [checkForReleases]);
  return (
    <div className={`select-text text-xs text-discord-text-muted ${className}`}>
      Obby {APP_VERSION}
      {__APP_COMMIT__ && ` · ${__APP_COMMIT__}`}
      {checkForReleases && latest && (
        <button
          type="button"
          onClick={openSheet}
          className="ml-2 rounded bg-discord-primary/20 px-2 py-0.5 text-discord-text-link hover:bg-discord-primary/30"
        >
          <Trans>New release {latest.version}</Trans>
        </button>
      )}
    </div>
  );
};

export default SettingsPage;
