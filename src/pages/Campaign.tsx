import { useState } from "react";
import { closeCampaign, messageOf, revealCampaignFolder } from "../api/campaign";
import type { CampaignInfo } from "../api/bindings/CampaignInfo";

type Props = { campaign: CampaignInfo; onClosed: () => void };

export default function Campaign({ campaign, onClosed }: Props) {
  const [status, setStatus] = useState(campaign.recentsError?.message ?? "");

  async function run(action: () => Promise<void>) {
    setStatus("");
    try {
      await action();
    } catch (e) {
      setStatus(messageOf(e));
    }
  }

  return (
    <section>
      <h2 className="app-page-title">{campaign.name}</h2>
      <div className="at-orn">
        <i />
      </div>
      <p className="at-meta">{campaign.path}</p>
      <div className="app-actions">
        <button type="button" className="at-textlink" onClick={() => run(async () => void (await revealCampaignFolder()))}>
          Open Campaign Folder
        </button>
        <button
          type="button"
          className="at-textlink"
          onClick={() =>
            run(async () => {
              await closeCampaign();
              onClosed();
            })
          }
        >
          Close Campaign
        </button>
      </div>
      {status && (
        <p className="at-meta app-status" role="status">
          {status}
        </p>
      )}
    </section>
  );
}
