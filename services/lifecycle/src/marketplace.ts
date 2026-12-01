import type { DatabaseSync } from "node:sqlite";

export interface Listing {
  address: string;
  sponsor: string;
  terms: ListingTerms;
  organization: string;
  skills: string;
  requirements: string;
}
export interface ListingTerms {
  title: string; note: string; verifier: string; internshipId: string; milestoneId: string;
  rewardAmountRaw: string; assignBy: string; submitBy: string; owner: string; repository: string; manifest: string;
}
type Application = { student: string; status: "Applied" | "Accepted" | "Closed" };

export function createMarketplace(db: DatabaseSync, write: (action: () => boolean) => boolean) {
  return {
    publish(listing: Listing): boolean {
      return db.prepare("INSERT INTO marketplace_listings VALUES(?,?,?) ON CONFLICT(address) DO NOTHING")
        .run(listing.address, listing.sponsor, JSON.stringify(listing)).changes === 1;
    },
    list(wallet: string, now: number) {
      return db.prepare(`SELECT l.data, a.student, a.status,
        (SELECT student FROM marketplace_applications WHERE listing=l.address AND status='Accepted') AS accepted
        FROM marketplace_listings l LEFT JOIN marketplace_applications a ON a.listing=l.address AND a.student=?
        WHERE l.sponsor=? OR a.student IS NOT NULL OR
        (CAST(json_extract(l.data,'$.terms.assignBy') AS INTEGER)>? AND NOT EXISTS
          (SELECT 1 FROM marketplace_applications WHERE listing=l.address AND status='Accepted'))
        ORDER BY l.rowid DESC LIMIT 100`).all(wallet, wallet, now).map(row => {
        const listing = JSON.parse(String(row.data)) as Listing;
        const applications = listing.sponsor === wallet
          ? db.prepare("SELECT student,status FROM marketplace_applications WHERE listing=? ORDER BY rowid LIMIT 100").all(listing.address) as Application[]
          : row.student ? [{ student: wallet, status: row.status as Application["status"] }] : [];
        return { ...listing, applications, acceptedStudent: listing.sponsor === wallet || row.accepted === wallet ? row.accepted as string | null : null };
      });
    },
    apply(address: string, wallet: string, now: number): boolean {
      return db.prepare(`INSERT INTO marketplace_applications
        SELECT address, ?, 'Applied' FROM marketplace_listings l WHERE address=? AND sponsor<>?
        AND json_extract(data,'$.terms.verifier')<>?
        AND CAST(json_extract(data,'$.terms.assignBy') AS INTEGER)>?
        AND NOT EXISTS (SELECT 1 FROM marketplace_applications WHERE listing=l.address AND status='Accepted')
        AND (SELECT count(*) FROM marketplace_applications WHERE listing=l.address)<100
        ON CONFLICT(listing,student) DO NOTHING`).run(wallet, address, wallet, wallet, now).changes === 1;
    },
    accept(address: string, sponsor: string, student: string, now: number): boolean {
      return write(() => {
        const changed = db.prepare(`UPDATE marketplace_applications SET status='Accepted'
          WHERE listing=? AND student=? AND status='Applied'
          AND EXISTS (SELECT 1 FROM marketplace_listings WHERE address=? AND sponsor=?
            AND CAST(json_extract(data,'$.terms.assignBy') AS INTEGER)>?)
          AND NOT EXISTS (SELECT 1 FROM marketplace_applications WHERE listing=? AND status='Accepted')`)
          .run(address, student, address, sponsor, now, address).changes;
        if (changed !== 1) return false;
        db.prepare("UPDATE marketplace_applications SET status='Closed' WHERE listing=? AND status='Applied'").run(address);
        return true;
      });
    },
  };
}
