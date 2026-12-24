import { useEffect, useRef, useState } from "react";
import {
  createCampaign,
  getSettings,
  messageOf,
  openCampaign,
  pickFolder,
  recentCampaigns,
  setDefaultFolder,
  updateSettings,
} from "../api/campaign";
import type { CampaignInfo } from "../api/bindings/CampaignInfo";
import type { RecentCampaign } from "../api/bindings/RecentCampaign";
import type { Settings } from "../api/bindings/Settings";

import Action, { Ink } from "../components/Action";
import Paige from "../components/Paige";
import { isInk, useTheme, useZoom } from "../state/settings";

type Props = { onOpened: (campaign: CampaignInfo) => Promise<void> };

export default function Welcome({ onOpened }: Props) {
  const [recent, setRecent] = useState<RecentCampaign[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [parent, setParent] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [status, setStatus] = useState("");
  const [pleased, setPleased] = useState(false);
  const busy = useRef(false);

  useEffect(() => {
    recentCampaigns().then(setRecent, (e) => setStatus(messageOf(e)));
    getSettings().then(setSettings, (e) => setStatus(messageOf(e)));
  }, []);

  const defaultPath = settings?.defaultFolder ?? undefined;

  async function run(action: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true;
    setStatus("");
    setPleased(false);
    try {
      await action();
    } catch (e) {
      setStatus(messageOf(e));
    } finally {
      busy.current = false;
    }
  }

  useZoom(settings, (patch) => void run(async () => setSettings(await updateSettings(patch))));

  useTheme(settings);

  const newCampaign = () =>
    run(async () => {
      const picked = await pickFolder(defaultPath);
      if (picked) setParent(picked);
    });
  const create = () =>
    run(async () => {
      if (parent) await onOpened(await createCampaign(parent, name));
    });
  const openOther = () =>
    run(async () => {
      const picked = await pickFolder(defaultPath);
      if (picked) await onOpened(await openCampaign(picked));
    });
  const chooseDefault = () =>
    run(async () => {
      const picked = await pickFolder(defaultPath);
      if (!picked) return;
      setSettings(await setDefaultFolder(picked));
      setPleased(true);
    });

  return (
    <Ink value={isInk(settings)}>
      <section className="app-welcome">
        <Paige mood={status ? "worried" : pleased ? "happy" : "idle"} />
        <h2 className="app-page-title">Campaigns</h2>
        <div className="at-orn">
          <i />
        </div>
        <div className="app-actions">
          <Action icon="add" worded onClick={newCampaign}>
            New Campaign…
          </Action>
          <Action icon="folder" worded onClick={openOther}>
            Open Campaign…
          </Action>
          <Action icon="star" worded onClick={chooseDefault}>
            Set Default Folder…
          </Action>
        </div>
        {settings?.defaultFolder && <p className="at-meta">Default folder: {settings.defaultFolder}</p>}
        {parent !== null && (
          <form
            className="app-actions"
            onSubmit={(e) => {
              e.preventDefault();
              create();
            }}
          >
            <label className="at-meta" htmlFor="campaign-name">
              Campaign name, in {parent}
            </label>
            <input
              id="campaign-name"
              className="at-field"
              name="campaignName"
              autoComplete="off"
              autoFocus
              placeholder="Name your campaign…"
              value={name}
              onChange={(e) => setName(e.currentTarget.value)}
            />
            <Action icon="save" worded type="submit">
              Create
            </Action>
          </form>
        )}
        {status && (
          <p className="at-meta app-status" role="status">
            {status}
          </p>
        )}
        {recent.length > 0 && (
          <>
            <h3 className="at-sechead">
              Recent<span className="at-count">{recent.length}</span>
            </h3>
            <ul className="app-list">
              {recent.map((r) => (
                <li key={r.path}>
                  <button
                    type="button"
                    className="at-row"
                    onClick={() => run(async () => await onOpened(await openCampaign(r.path)))}
                  >
                    <span className="at-title">{r.name}</span>
                    <span className="at-sub">
                      {r.missing ? "Folder not found · " : ""}
                      {r.path}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </Ink>
  );
}
