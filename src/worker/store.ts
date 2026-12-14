// The plugin's state: leads and launches, kept in the plugin's storage (it survives updates and restarts).
import type { LaunchRecord, LeadRecord } from "../shared/views";
import type { OrcaWorker } from "./adapter";

interface Saved {
  leads: LeadRecord[];
  launches: LaunchRecord[];
}

const MAX_LAUNCHES = 1000;
const MAX_LEAD_AGE = 30 * 24 * 60 * 60_000;

export class Store {
  private state: Saved = { leads: [], launches: [] };
  private saving: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly orca: OrcaWorker) {}

  async load(): Promise<void> {
    const saved = (await this.orca.storage.get("state").catch(() => null)) as Partial<Saved> | null;
    if (!saved || typeof saved !== "object") return;
    this.state = {
      leads: Array.isArray(saved.leads) ? saved.leads : [],
      launches: Array.isArray(saved.launches) ? saved.launches : [],
    };
  }

  private save(): void {
    if (this.saving) clearTimeout(this.saving);
    this.saving = setTimeout(() => {
      this.saving = null;
      void this.orca.storage.set("state", this.state).catch(() => undefined);
    }, 300);
  }

  leads(): LeadRecord[] {
    return this.state.leads;
  }

  lead(terminalId: string): LeadRecord | undefined {
    return this.state.leads.find((lead) => lead.terminalId === terminalId);
  }

  setLead(record: LeadRecord): void {
    this.state.leads = [record, ...this.state.leads.filter((lead) => lead.terminalId !== record.terminalId)];
    const cutoff = Date.now() - MAX_LEAD_AGE;
    this.state.leads = this.state.leads.filter((lead) => Date.parse(lead.adoptedAt) >= cutoff);
    this.save();
  }

  patchLeadState(terminalId: string, state: string): void {
    const lead = this.lead(terminalId);
    if (!lead || lead.state === state) return;
    lead.state = state;
    this.save();
  }

  removeLead(terminalId: string): void {
    this.state.leads = this.state.leads.filter((lead) => lead.terminalId !== terminalId);
    this.save();
  }

  launches(): LaunchRecord[] {
    return this.state.launches;
  }

  launch(id: string): LaunchRecord | undefined {
    return this.state.launches.find((launch) => launch.id === id);
  }

  addLaunch(record: LaunchRecord): LaunchRecord {
    this.state.launches.push(record);
    if (this.state.launches.length > MAX_LAUNCHES) this.state.launches = this.state.launches.slice(-MAX_LAUNCHES);
    this.save();
    return record;
  }

  removeLaunch(id: string): void {
    this.state.launches = this.state.launches.filter((launch) => launch.id !== id);
    this.save();
  }

  patchLaunch(id: string, patch: Partial<LaunchRecord>): void {
    const launch = this.launch(id);
    if (!launch) return;
    Object.assign(launch, patch);
    this.save();
  }
}
