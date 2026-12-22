import Link from "next/link";
import { PageHeader } from "@/components/shell/PageHeader";
import CrateAdmin from "@/components/flatcrates/CrateAdmin";
import AddonLibrary from "@/components/flatcrates/AddonLibrary";
import { addonLibrary } from "@/lib/flatcode/addons";
import { requireAdmin } from "@/lib/auth/guards";
import { crateSettings } from "@/lib/flatcode/crate-settings";
import { admin } from "@/lib/flatcode/admin";

export const dynamic = "force-dynamic";

export default async function FlatCrates() {
  await requireAdmin();
  const actor = await admin(new Request("https://localhost/"));
  if (actor instanceof Response) return <p>Administrator access required.</p>;
  return (
    <>
      <PageHeader eyebrow="Admin" title="FlatCrates"
        description="Assign file access, public catalog integrations and private tools to individual team members. Read-only defaults for everyone apply only to personal workspaces."
        actions={<><a className="fc-btn fc-btn-on-dark" href="#browse">Add for everyone</a>
          <Link className="fc-btn fc-btn-on-dark" href="/me/flatcrates">My FlatCrates</Link></>} />
      <CrateAdmin initial={crateSettings()} />
      <div className="mx-auto max-w-6xl p-4 sm:p-6"><AddonLibrary items={addonLibrary(actor)} admin /></div>
    </>
  );
}
