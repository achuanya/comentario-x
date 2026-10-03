import { Service, signal } from '@angular/core';

/** Message read out by assistive technology. */
export interface Announcement {
    /** Sequence number, which makes a repeated message a new one. */
    readonly seq: number;
    /** Message ID, as understood by ServerMessageComponent. */
    readonly messageId: string;
}

/**
 * Service that has messages read out by assistive technology without showing them, through the polite live region
 * the app component renders.
 */
@Service()
export class AnnounceService {

    /** How long an announcement stays in the live region, in milliseconds. */
    static readonly DURATION = 5000;

    private readonly _current = signal<Announcement | undefined>(undefined);
    private seq = 0;
    private timer?: ReturnType<typeof setTimeout>;

    /** The current announcement, if any. */
    readonly current = this._current.asReadonly();

    /**
     * Announce the message with the given ID.
     */
    announce(messageId: string): void {
        clearTimeout(this.timer);
        this._current.set({seq: ++this.seq, messageId});
        this.timer = setTimeout(() => this._current.set(undefined), AnnounceService.DURATION);
    }
}
