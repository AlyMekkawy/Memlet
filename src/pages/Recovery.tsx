import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import type { EntrySummary } from "../api/bindings/EntrySummary";
import type { Failed } from "../api/bindings/Failed";
import type { Findings } from "../api/bindings/Findings";
import type { LostFile } from "../api/bindings/LostFile";
import type { LostLink } from "../api/bindings/LostLink";
import type { Repair } from "../api/bindings/Repair";
import { messageOf } from "../api/campaign";
import { rebuildIndexes, repair, scanCampaign } from "../api/recovery";
import Action from "../components/Action";
import Paige from "../components/Paige";

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const DONE: Record<Repair, (n: number) => string> = {
  missing: (n) => `${count(n, "empty text file", "empty text files")} created.`,
  unlisted: (n) => `${count(n, "note", "notes")} added.`,
  links: (n) => `${count(n, "entity", "entities")} created.`,
  images: (n) => `${count(n, "spare file", "spare files")} deleted.`,
  maps: (n) => `${count(n, "map is", "maps are")} back on the Map page, as “Restored Map”.`,
};

export default function Recovery({ onOpen }: { onOpen: (entry: EntrySummary) => void }) {
  const [found, setFound] = useState<Findings | null>(null);
  const [asking, setAsking] = useState<Repair | null>(null);
  const [scanning, setScanning] = useState(true);
  const [status, setStatus] = useState("");
  const [problem, setProblem] = useState("");
  const [failed, setFailed] = useState<Failed[]>([]);
  const busy = useRef(false);

  const run = useCallback(async (action?: () => Promise<string>) => {
    if (busy.current) return;
    busy.current = true;
    setAsking(null);
    setStatus("");
    setProblem("");
    setFailed([]);
    try {
      if (action) setStatus(await action());
      setScanning(true);
      setFound(await scanCampaign());
    } catch (e) {
      setProblem(messageOf(e));
    }
    setScanning(false);
    busy.current = false;
  }, []);

  useEffect(() => void run(), [run]);

  const rebuild = () =>
    run(async () => {
      const { done, kept } = await rebuildIndexes();
      const left = kept === 0 ? "" : ` ${count(kept, "entry has", "entries have")} no readable text file, so ${kept === 1 ? "it kept what it" : "they kept what they"} had.`;
      return `Search and links rebuilt from ${count(done, "entry", "entries")}.${left}`;
    });

  const fix = (kind: Repair, ids: string[]) =>
    run(async () => {
      const outcome = await repair(kind, ids);
      setFailed(outcome.failed);
      return DONE[kind](outcome.done);
    });

  const offer = (kind: Repair, ids: string[], action: string, warning: string, go = action) => (
    <Offer
      action={action}
      warning={warning}
      go={go}
      open={asking === kind}
      onAsk={(open) => setAsking(open ? kind : null)}
      onGo={() => void fix(kind, ids)}
    />
  );
  const opener = (entry: EntrySummary) => (
    <button key={entry.id} type="button" className="at-textlink" onClick={() => onOpen(entry)}>
      {entry.title}
    </button>
  );
  const linked = ({ key, name, entries, pages }: LostLink) => (
    <li key={key}>
      <span className="at-title">[[{name}]]</span>
      {pages.length > 0 && (
        <p className="at-meta">
          {pages[0].deleted
            ? "The entity it opens was deleted. Restore it to make the link work:"
            : `More than one entity is called ${name}. Use a lookup key in the link instead:`}{" "}
          {pages.map(opener)}
        </p>
      )}
      <p className="at-meta">In {entries.map(opener)}</p>
    </li>
  );
  const lost = ({ path, uses, entry, outside }: LostFile) => (
    <li key={path}>
      <span className="at-title">{uses.join(", ") || "A picture nothing uses"}</span>
      <p className="at-meta">
        {path}
        {outside && " · This path points outside the campaign folder, so Memlet doesn't open it."}
      </p>
      {entry && <p className="at-meta">On {opener(entry)}</p>}
    </li>
  );

  const unknown = found?.links.filter((link) => link.pages.length === 0) ?? [];
  const unclear = found?.links.filter((link) => link.pages.length > 0) ?? [];
  const spare = found?.duplicates.reduce((sum, same) => sum + same.spare, 0) ?? 0;
  const { maps: removed = [], ...problems } = found ?? {};
  const healthy = found !== null && Object.values(problems).every((list) => list.length === 0);

  return (
    <section>
      <h2 className="app-page-title">Recovery</h2>
      <div className="at-orn">
        <i />
      </div>
      <div className="app-actions">
        <Action icon="scan" onClick={() => void run()}>
          Scan Again
        </Action>
        <Action icon="reset" onClick={() => void rebuild()}>
          Rebuild Search and Links
        </Action>
        <span className="at-meta app-status" role="status">
          {scanning && !status ? "Scanning…" : status}
        </span>
      </div>
      {(problem || failed.length > 0) && (
        <div className="at-meta app-status" role="alert">
          {problem || failed.map((f, n) => <p key={n}>{`${f.name}: ${f.message}`}</p>)}
        </div>
      )}
      {problem ? (
        <Paige mood="worried" />
      ) : (
        healthy && (
          <>
            <Paige mood="happy" />
            <p className="at-meta app-status">No problems found.</p>
          </>
        )
      )}
      {found && !problem && (
        <>
          <Problems title="Damaged Database" total={found.damage.length}>
            {found.damage.map((text) => (
              <li key={text}>{text}</li>
            ))}
          </Problems>
          <Problems
            title="Missing Text Files"
            total={found.missing.length}
            about="The entries folder has no text file for these. If you have a copy, put it back and scan again."
            offer={offer(
              "missing",
              found.missing.map((entry) => entry.id),
              "Create Empty Files",
              `This makes ${count(found.missing.length, "new, empty text file", "new, empty text files")}. The lost text doesn't come back.`,
            )}
          >
            {found.missing.map((entry) => (
              <li key={entry.id}>
                <span className="at-title">{entry.title}</span>
                {entry.deleted && <span className="at-meta"> Deleted</span>}
              </li>
            ))}
          </Problems>
          <Problems
            title="Unlisted Text Files"
            total={found.unlisted.length}
            about="These are in the entries folder, but the campaign doesn't know them."
            offer={offer(
              "unlisted",
              found.unlisted.map((file) => file.id),
              "Add as Notes",
              `This adds ${count(found.unlisted.length, "note", "notes")} to the Journal. The text stays exactly as it is, but the file can get a new name in the entries folder.`,
            )}
          >
            {found.unlisted.map((file) => (
              <li key={file.id}>
                <span className="at-title">{file.title}</span>
              </li>
            ))}
          </Problems>
          <Problems
            title="Links Without an Entity"
            total={unknown.length}
            offer={offer(
              "links",
              unknown.map((link) => link.key),
              "Create Entities",
              `This makes ${count(unknown.length, "entity", "entities")} of type Other, each with an empty page, so the links above work.`,
            )}
          >
            {unknown.map(linked)}
          </Problems>
          <Problems title="Unclear Links" total={unclear.length}>
            {unclear.map(linked)}
          </Problems>
          <Problems
            title="Missing Images"
            total={found.images.length}
            about="The picture file isn't where the campaign expects it. If you have a copy, put it back and scan again."
          >
            {found.images.map(lost)}
          </Problems>
          <Problems
            title="Missing Map Overlays"
            total={found.overlays.length}
            about="The file with the map's regions isn't where the campaign expects it. If you have a copy, put it back and scan again, or add the SVG again on the Map page."
          >
            {found.overlays.map(lost)}
          </Problems>
          <Problems
            title="Duplicate Images"
            total={found.duplicates.length}
            about="These pictures are stored more than once."
            offer={offer(
              "images",
              found.duplicates.map((same) => same.id),
              "Merge Duplicates",
              `Maps with the same picture will share one file, and ${count(spare, "spare file is", "spare files are")} deleted for good. Every map and portrait keeps its picture.`,
              "Delete Spare Files",
            )}
          >
            {found.duplicates.map((same) => (
              <li key={same.id}>
                <span className="at-title">{same.uses.join(", ") || "A picture nothing uses"}</span>
                <p className="at-meta">{count(same.spare, "spare copy", "spare copies")}</p>
              </li>
            ))}
          </Problems>
          <Problems title="Removed Maps" total={removed.length} about="You removed these from the Map page. Their drawings are still in the campaign folder.">
            {removed.map(({ id, names, parts }) => (
              <li key={id}>
                <span className="at-title">
                  {names.slice(0, 3).join(", ") || "A map without names"}
                  {names.length > 3 && " and more"}
                </span>
                <p className="at-meta">{count(parts, "shape or place", "shapes and places")}</p>
                <Action icon="reset" worded onClick={() => void fix("maps", [id])}>
                  Bring Back
                </Action>
              </li>
            ))}
          </Problems>
        </>
      )}
    </section>
  );
}

type ProblemsProps = { title: string; total: number; about?: string; offer?: ReactNode; children: ReactNode };

function Problems({ title, total, about, offer, children }: ProblemsProps) {
  if (total === 0) return null;
  return (
    <section aria-label={title}>
      <h3 className="at-sechead">
        {title} <span className="at-count">{total}</span>
      </h3>
      {about && <p className="at-meta">{about}</p>}
      <ul className="app-list at-problems">{children}</ul>
      {offer}
    </section>
  );
}

type OfferProps = {
  action: string;
  warning: string;
  go: string;
  open: boolean;
  onAsk: (open: boolean) => void;
  onGo: () => void;
};

function Offer({ action, warning, go, open, onAsk, onGo }: OfferProps) {
  if (!open) {
    return (
      <div className="app-actions">
        <Action icon="paw" worded onClick={() => onAsk(true)}>
          {action}…
        </Action>
      </div>
    );
  }
  return (
    <fieldset className="at-confirm" aria-label={action}>
      <p className="at-meta">{warning}</p>
      <div className="app-actions">
        <Action icon="save" worded onClick={onGo}>
          {go}
        </Action>
        <Action icon="close" worded autoFocus onClick={() => onAsk(false)}>
          Cancel
        </Action>
      </div>
    </fieldset>
  );
}
