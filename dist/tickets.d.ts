import type { Ticket } from './contracts.js';
/** One route lifetime, one action family. Consume before awaiting any rechecks. */
export declare class Tickets<T extends Ticket> {
    #private;
    issue(fields: Omit<T, 'ticket' | 'expires'>): T;
    take(ticket: string, login: string, host: string): T;
    dismiss(ticket: string): void;
    dispose(): void;
}
