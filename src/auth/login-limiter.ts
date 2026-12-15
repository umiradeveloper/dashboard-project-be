/**
 * Pembatas percobaan login (per alamat IP + email), di memori.
 * 5 kali salah dalam 15 menit → dikunci sampai jendela 15 menit itu lewat.
 */
export class LoginLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly max = 5,
    private readonly windowMs = 15 * 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  private key(ip: string, email: string) {
    return `${ip}|${email}`;
  }

  private recent(k: string): number[] {
    const cutoff = this.now() - this.windowMs;
    const list = (this.hits.get(k) || []).filter((t) => t > cutoff);
    if (list.length) this.hits.set(k, list);
    else this.hits.delete(k);
    return list;
  }

  /** Sisa milidetik penguncian, atau 0 bila boleh mencoba. */
  lockedFor(ip: string, email: string): number {
    const list = this.recent(this.key(ip, email));
    if (list.length < this.max) return 0;
    return list[0] + this.windowMs - this.now();
  }

  fail(ip: string, email: string) {
    const k = this.key(ip, email);
    this.hits.set(k, [...this.recent(k), this.now()]);
  }

  reset(ip: string, email: string) {
    this.hits.delete(this.key(ip, email));
  }
}
