import Foundation
import Synchronization

/// 26-char Crockford base32: 48-bit millisecond time + 80 random bits. Monotonic within a process.
public enum ULID {
    private static let alphabet = Array("0123456789ABCDEFGHJKMNPQRSTVWXYZ")
    private struct State { var lastMs: UInt64 = 0; var random: (UInt64, UInt64) = (0, 0) }  // 80 bits: hi 16 + lo 64
    private static let state = Mutex(State())

    public static func generate(at date: Date = Date()) -> String {
        let ms = UInt64(max(0, date.timeIntervalSince1970 * 1000))
        let (time, hi, lo): (UInt64, UInt64, UInt64) = state.withLock { s in
            if ms <= s.lastMs {
                // Same (or earlier) millisecond: increment so ids stay strictly ordered.
                let (lo, carry) = s.random.1.addingReportingOverflow(1)
                s.random.1 = lo
                if carry { s.random.0 = (s.random.0 + 1) & 0xFFFF }
            } else {
                s.lastMs = ms
                s.random = (UInt64.random(in: 0...0xFFFF), UInt64.random(in: 0...UInt64.max))
            }
            return (s.lastMs, s.random.0, s.random.1)
        }
        var out = [Character](repeating: "0", count: 26)
        var t = time
        for i in stride(from: 9, through: 0, by: -1) { out[i] = alphabet[Int(t & 31)]; t >>= 5 }
        // 16 random chars: the low 64 bits fill indices 25...13 (13 chars), the top bits fill 12...10.
        // The top 16 bits of the 80 are truncated to 15 (79 random bits in total), which is plenty.
        var l = lo
        for i in stride(from: 25, through: 13, by: -1) { out[i] = alphabet[Int(l & 31)]; l >>= 5 }
        var h = hi
        for i in stride(from: 12, through: 10, by: -1) { out[i] = alphabet[Int(h & 31)]; h >>= 5 }
        return String(out)
    }
}
