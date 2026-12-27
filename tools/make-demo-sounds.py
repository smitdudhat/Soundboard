"""Synthesizes the bundled demo sounds (original, generated from scratch). Run: python3 tools/make-demo-sounds.py"""
import math, os, random, struct, wave

SR = 44100
OUT = os.path.join(os.path.dirname(__file__), '..', 'demo-sounds')
random.seed(7)
TAU = 2 * math.pi


def save(name, samples):
    peak = max(abs(x) for x in samples) or 1
    gain = 0.89 / peak
    fade = int(SR * 0.008)
    n = len(samples)
    with wave.open(os.path.join(OUT, name + '.wav'), 'w') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
        out = bytearray()
        for i, x in enumerate(samples):
            edge = min(1, i / fade, (n - 1 - i) / fade)
            out += struct.pack('<h', int(x * gain * edge * 32767))
        w.writeframes(bytes(out))
    print(f'{name}: {n / SR:.2f}s')


def brass(freq_at, dur, harmonics=8, vib=0.0):
    """Bright sawtooth-like tone; freq_at(t) gives the pitch at time t."""
    out, phase = [], 0.0
    for i in range(int(SR * dur)):
        t = i / SR
        f = freq_at(t) * (1 + vib * math.sin(TAU * 5.5 * t))
        phase += TAU * f / SR
        out.append(sum(math.sin(phase * h) / h for h in range(1, harmonics + 1)))
    return out


def env(samples, attack=0.01, release=0.08):
    n = len(samples)
    a, r = int(SR * attack), int(SR * release)
    return [x * min(1, i / a, (n - i) / r) for i, x in enumerate(samples)]


def noise(dur, cutoff=0.5):
    out, y = [], 0.0
    for _ in range(int(SR * dur)):
        y += cutoff * (random.uniform(-1, 1) - y)
        out.append(y)
    return out


def mix_at(dst, src, at, gain=1.0):
    start = int(at * SR)
    if len(dst) < start + len(src):
        dst.extend([0.0] * (start + len(src) - len(dst)))
    for i, x in enumerate(src):
        dst[start + i] += x * gain


def decay(samples, rate):
    return [x * math.exp(-rate * i / SR) for i, x in enumerate(samples)]


def sine(freq_at, dur):
    out, phase = [], 0.0
    for i in range(int(SR * dur)):
        phase += TAU * freq_at(i / SR) / SR
        out.append(math.sin(phase))
    return out


# Air Horn: three detuned brassy voices
horn = [0.0]
for f in (392, 466, 587):
    mix_at(horn, env(brass(lambda t, f=f: f * (1 - 0.04 * math.exp(-t * 30)), 1.3, 14), 0.015, 0.12), 0)
save('Air Horn', horn)

# Ding: bell partials
ding = [0.0]
for mult, g, r in ((1, 1, 3.2), (2.76, 0.45, 5), (5.4, 0.25, 8), (8.9, 0.12, 12)):
    mix_at(ding, decay(sine(lambda t, m=mult: 1175 * m, 1.8), r), 0, g)
save('Ding', ding)

# Sad Trombone: four falling notes, the last one long and drooping
sad, t0 = [0.0], 0.0
for f, d in ((311, 0.42), (294, 0.42), (277, 0.42), (262, 1.3)):
    last = d > 1
    note = brass(lambda t, f=f, last=last: f * (1 - (0.10 * t if last else 0.025 * t / 0.42)), d, 7, 0.012 if last else 0)
    mix_at(sad, env(note, 0.03, 0.5 if last else 0.08), t0)
    t0 += d + 0.03
save('Sad Trombone', sad)

# Drum Roll: accelerating snare hits, then a cymbal crash
roll, t0 = [0.0], 0.0
while t0 < 1.7:
    hit = decay(noise(0.07, 0.75), 55)
    mix_at(roll, hit, t0, 0.35 + 0.4 * t0 / 1.7)
    t0 += 0.085 - 0.05 * (t0 / 1.7) + random.uniform(-0.004, 0.004)
mix_at(roll, decay(sine(lambda t: 90 * math.exp(-t * 6) + 50, 0.4), 9), 1.72, 1.2)
mix_at(roll, decay(noise(1.4, 0.95), 3.2), 1.72, 0.9)
save('Drum Roll', roll)

# Laser: fast downward sweep
save('Laser', decay(brass(lambda t: 2400 * math.exp(-t * 7) + 180, 0.45, 3), 5))

# Boing: springy wobble
save('Boing', decay(sine(lambda t: 190 + 130 * math.exp(-t * 2.5) * math.sin(TAU * 11 * t) + 120 * math.exp(-t * 6), 1.1), 3))

# Applause: many short claps over a soft crowd bed
clap = [0.0]
mix_at(clap, env(noise(3.2, 0.25), 0.3, 0.9), 0, 0.5)
for _ in range(520):
    at = random.uniform(0, 2.9)
    swell = min(1, at / 0.4, (3.1 - at) / 0.9)
    mix_at(clap, decay(noise(0.03, random.uniform(0.45, 0.9)), 130), at, random.uniform(0.25, 0.7) * swell)
save('Applause', clap)

# Ta-Da: quick pickup note, then a held major chord
tada = [0.0]
mix_at(tada, env(brass(lambda t: 392, 0.16, 9), 0.01, 0.05), 0, 0.8)
for f in (523.25, 659.25, 783.99, 1046.5):
    mix_at(tada, env(brass(lambda t, f=f: f, 1.2, 9, 0.004), 0.012, 0.5), 0.2, 0.55)
save('Ta-Da', tada)

# Buzzer: harsh low square for wrong answers
buzz = [(1 if math.sin(TAU * 110 * i / SR) > 0 else -1) * 0.6 + (1 if math.sin(TAU * 117 * i / SR) > 0 else -1) * 0.4
        for i in range(int(SR * 0.8))]
save('Buzzer', env(buzz, 0.005, 0.03))

# Rimshot: ba-dum-tss
rim = [0.0]
for at, f in ((0, 180), (0.17, 130)):
    mix_at(rim, decay(sine(lambda t, f=f: f * (1 + 0.6 * math.exp(-t * 40)), 0.25), 14), at)
    mix_at(rim, decay(noise(0.12, 0.8), 40), at, 0.45)
mix_at(rim, decay(noise(1.1, 0.97), 4.5), 0.42, 0.8)
save('Rimshot', rim)
