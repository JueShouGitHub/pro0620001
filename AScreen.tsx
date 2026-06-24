/**
 * 🚀 VELOCITY — URL Speed Test
 * Warm-toned dashboard style · Analog speedometer · Custom target URL
 * Single-file RN TSX · Zero deps (fetch + Animated only) · iOS-first
 *
 * Speed test principle:
 *  - Ping/Jitter: Send HEAD requests to target URL, measure round-trip time
 *  - Download: Fully fetch target URL content, calculate Mbps using (bytes*8)/time
 *  - Upload: POST ~1.5MB data to Cloudflare reference node to calculate Mbps
 *    (Most websites reject arbitrary uploads, so upload uses reference node)
 */
import React, { useState, useRef, useCallback, useEffect } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet,
  Animated, Easing, Dimensions, ScrollView, ActivityIndicator,
  TextInput, KeyboardAvoidingView, Platform, Keyboard,
  ImageBackground,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

const W = Math.min(Dimensions.get('window').width, 390);

// ── Design System (warm) ────────────────────────────────────────────────────────
const DS = {
  bg: '#F0EDE6', surface: 'rgba(255,255,255,0.88)',
  ink: '#08221A', inkMid: '#134D2F', inkLight: '#1A7040',
  gold: '#C4901F', goldBright: '#E8B93E', goldFaint: 'rgba(196,144,31,0.13)',
  red: '#B83030', redFaint: 'rgba(184,48,48,0.11)',
  muted: '#8AA898', border: 'rgba(8,34,26,0.09)', borderGold: 'rgba(196,144,31,0.28)',
  white: '#FFFFFF',
  shadow: { shadowColor: '#08221A', shadowOpacity: 0.12, shadowRadius: 16, shadowOffset: { width: 0, height: 6 } },
  shadowSm: { shadowColor: '#08221A', shadowOpacity: 0.07, shadowRadius: 8, shadowOffset: { width: 0, height: 2 } },
};

// ── URL helpers ───────────────────────────────────────────────────────────────────
const normalizeUrl = (input: string): string => {
  const v = input.trim();
  if (!v) return '';
  if (!/^https?:\/\//i.test(v)) return 'https://' + v;
  return v;
};
const isValidUrl = (v: string) => /^https?:\/\/[^\s]+\.[^\s]{2,}/i.test(v);
const getHost = (v: string) => {
  const m = v.match(/^https?:\/\/([^\/\?#]+)/i);
  return m ? m[1] : v;
};
const appendCacheBuster = (url: string) =>
  url + (url.includes('?') ? '&' : '?') + 'cb=' + Date.now();

const EXAMPLE_HOSTS = ['apple.com', 'github.com', 'cloudflare.com'];

// ── Cloudflare reference endpoint (upload only — most sites reject arbitrary uploads) ──
const UP_URL = 'https://speed.cloudflare.com/__up';
const UPLOAD_BYTES = 1_500_000;
const PING_SAMPLES = 5;

// ── Measurement helpers ──────────────────────────────────────────────────────────
const pingOnce = async (url: string): Promise<number> => {
  const t0 = Date.now();
  await fetch(appendCacheBuster(url), { method: 'HEAD', headers: { 'Cache-Control': 'no-cache' } });
  return Date.now() - t0;
};

const measurePing = async (url: string, samples = PING_SAMPLES) => {
  const times: number[] = [];
  for (let i = 0; i < samples; i++) {
    try { times.push(await pingOnce(url)); } catch { /* skip a dropped sample */ }
  }
  if (times.length === 0) throw new Error('Target URL unreachable, please check if the URL is correct');
  const avg = times.reduce((a, b) => a + b, 0) / times.length;
  const jitter = Math.max(...times) - Math.min(...times);
  return { avg, jitter };
};

const measureDownload = async (url: string): Promise<number> => {
  const t0 = Date.now();
  const res = await fetch(appendCacheBuster(url), { headers: { 'Cache-Control': 'no-cache' } });
  const blob = await res.blob();
  const dt = Math.max(0.02, (Date.now() - t0) / 1000);
  if (!blob.size) throw new Error('Target URL did not return valid data');
  return (blob.size * 8) / dt / 1_000_000;
};

const measureUpload = async (bytes = UPLOAD_BYTES): Promise<number> => {
  const payload = 'x'.repeat(bytes);
  const t0 = Date.now();
  await fetch(UP_URL, { method: 'POST', body: payload, headers: { 'Content-Type': 'text/plain' } });
  const dt = Math.max(0.02, (Date.now() - t0) / 1000);
  return (bytes * 8) / dt / 1_000_000;
};

const rating = (mbps: number) => {
  if (mbps >= 80) return { label: 'Ultra Fast', color: DS.inkLight };
  if (mbps >= 30) return { label: 'Smooth', color: DS.gold };
  if (mbps >= 8) return { label: 'Average', color: '#C46B1F' };
  return { label: 'Slow', color: DS.red };
};

const fmt = (n: number | null, digits = 1) => n === null ? '—' : n.toFixed(digits);

// ── Gauge geometry ────────────────────────────────────────────────────────────────
const GAUGE_R = 100;
const SWEEP = 250;
const START = -SWEEP / 2;
const MAX_SCALE = 150;
const TICK_COUNT = 26;

const mbpsToAngle = (mbps: number) =>
  START + (Math.max(0, Math.min(mbps, MAX_SCALE)) / MAX_SCALE) * SWEEP;

const Tick = ({ i }: { i: number }) => {
  const deg = START + (i / (TICK_COUNT - 1)) * SWEEP;
  const rad = (deg - 90) * Math.PI / 180;
  const major = i % 5 === 0;
  const len = major ? 13 : 6;
  const rOuter = GAUGE_R - 2;
  const px = GAUGE_R + rOuter * Math.cos(rad);
  const py = GAUGE_R + rOuter * Math.sin(rad);
  const frac = i / (TICK_COUNT - 1);
  const color = frac < 0.35 ? DS.red : frac < 0.7 ? DS.gold : DS.inkLight;
  return (
    <View style={{
      position: 'absolute', left: px - 1, top: py - len / 2,
      width: major ? 3 : 1.6, height: len, borderRadius: 2,
      backgroundColor: color, opacity: major ? 0.85 : 0.4,
      transform: [{ rotate: `${deg}deg` }],
    }} />
  );
};

type Phase = 'idle' | 'ping' | 'download' | 'upload' | 'done' | 'error';

export default function SpeedTestGaugeApp() {
  const [urlInput, setUrlInput] = useState('');
  const [urlError, setUrlError] = useState('');
  const [testedHost, setTestedHost] = useState('');

  const [phase, setPhase] = useState<Phase>('idle');
  const [ping, setPing] = useState<number | null>(null);
  const [jitter, setJitter] = useState<number | null>(null);
  const [downloadMbps, setDownloadMbps] = useState<number | null>(null);
  const [uploadMbps, setUploadMbps] = useState<number | null>(null);
  const [errMsg, setErrMsg] = useState('');
  const [displayMbps, setDisplayMbps] = useState(0);
  const [history, setHistory] = useState<{ time: string; host: string; down: number; up: number; ping: number }[]>([]);

  const needleVal = useRef(new Animated.Value(0)).current;
  const pulseAnim = useRef(new Animated.Value(0)).current;
  const inputShake = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const id = needleVal.addListener(({ value }) => setDisplayMbps(value));
    return () => needleVal.removeListener(id);
  }, [needleVal]);

  useEffect(() => {
    if (phase === 'idle' || phase === 'done' || phase === 'error') return;
    pulseAnim.setValue(0);
    Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, { toValue: 1, duration: 900, useNativeDriver: true, easing: Easing.inOut(Easing.ease) }),
        Animated.timing(pulseAnim, { toValue: 0, duration: 900, useNativeDriver: true, easing: Easing.inOut(Easing.ease) }),
      ])
    ).start();
  }, [phase, pulseAnim]);

  const animateNeedleTo = (val: number) => {
    Animated.timing(needleVal, { toValue: val, duration: 1100, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start();
  };

  const shakeInput = () => {
    Animated.sequence([
      Animated.timing(inputShake, { toValue: 8, duration: 50, useNativeDriver: true }),
      Animated.timing(inputShake, { toValue: -7, duration: 50, useNativeDriver: true }),
      Animated.timing(inputShake, { toValue: 5, duration: 45, useNativeDriver: true }),
      Animated.timing(inputShake, { toValue: 0, duration: 45, useNativeDriver: true }),
    ]).start();
  };

  const runTest = useCallback(async () => {
    const target = normalizeUrl(urlInput);
    if (!isValidUrl(target)) {
      setUrlError('Please enter a valid URL, e.g. example.com');
      shakeInput();
      return;
    }
    setUrlError('');
    Keyboard.dismiss();

    setErrMsg('');
    setPing(null); setJitter(null); setDownloadMbps(null); setUploadMbps(null);
    needleVal.setValue(0); setDisplayMbps(0);
    const host = getHost(target);
    setTestedHost(host);

    try {
      setPhase('ping');
      const { avg, jitter: jit } = await measurePing(target);
      setPing(avg); setJitter(jit);

      setPhase('download');
      const down = await measureDownload(target);
      setDownloadMbps(down);
      animateNeedleTo(down);
      await new Promise(r => setTimeout(r, 1150));

      setPhase('upload');
      const up = await measureUpload();
      setUploadMbps(up);

      setPhase('done');
      setHistory(h => [{
        time: new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }),
        host, down, up, ping: avg,
      }, ...h].slice(0, 5));
    } catch (e: any) {
      setPhase('error');
      setErrMsg(e?.message || 'Speed test failed, please check your network connection or target URL');
    }
  }, [needleVal, urlInput]);

  const needleDeg = mbpsToAngle(displayMbps);
  const q = rating(downloadMbps ?? displayMbps);
  const isTesting = phase === 'ping' || phase === 'download' || phase === 'upload';
  const btnLabel = phase === 'idle' ? '▶  Start Test'
    : isTesting ? (phase === 'ping' ? 'Measuring latency…' : phase === 'download' ? 'Measuring download speed…' : 'Measuring upload speed…')
      : phase === 'error' ? '↺  Retry Test'
        : '↺  Test Again';

  return (
    <SafeAreaView style={s.safe}>
      <ImageBackground
        source={require('./src/images/Launcher.png')}
        style={s.gameArea}
        resizeMode="cover"
      >
        <KeyboardAvoidingView style={{ flex: 1, opacity: 0.9 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView contentContainerStyle={s.root} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">

            {/* Header */}
            <View style={s.header}>
              <View>
                <Text style={s.eyebrow}>URL SPEED TEST</Text>
                {/* <Text style={s.title}>Speed Test</Text> */}
              </View>
              <View style={s.liveBadge}>
                <Animated.View style={[s.liveDot, { opacity: pulseAnim.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }) }]} />
                <Text style={s.liveText}>Live Test</Text>
              </View>
            </View>
            {/* URL input card */}
            <Animated.View style={[s.urlCard, { transform: [{ translateX: inputShake }] }]}>
              <Text style={s.urlLabel}>TARGET URL</Text>
              <View style={[s.urlInputRow, urlError ? s.urlInputRowError : null]}>
                <Text style={s.urlPrefix}>🔗</Text>
                <TextInput
                  style={s.urlInput}
                  value={urlInput}
                  onChangeText={(t) => { setUrlInput(t); if (urlError) setUrlError(''); }}
                  placeholder="example.com or https://example.com/file"
                  placeholderTextColor={DS.muted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  returnKeyType="go"
                  onSubmitEditing={runTest}
                  editable={!isTesting}
                />
                {urlInput.length > 0 && (
                  <TouchableOpacity onPress={() => { setUrlInput(''); setUrlError(''); }} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                    <Text style={s.urlClear}>✕</Text>
                  </TouchableOpacity>
                )}
              </View>
              {urlError ? (
                <Text style={s.urlErrorText}>{urlError}</Text>
              ) : (
                <View style={s.exampleRow}>
                  {EXAMPLE_HOSTS.map(h => (
                    <TouchableOpacity key={h} style={s.exampleChip} onPress={() => setUrlInput(h)} activeOpacity={0.7} disabled={isTesting}>
                      <Text style={s.exampleChipText}>{h}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              )}
            </Animated.View>

            {/* Gauge card */}
            <View style={s.gaugeCard}>
              <View style={s.gauge}>
                {Array.from({ length: TICK_COUNT }, (_, i) => <Tick key={i} i={i} />)}
                <View style={[s.needlePivot, { left: GAUGE_R - 1.5, top: GAUGE_R - 1.5 }]}>
                  <Animated.View style={[s.needleWrap, { transform: [{ rotate: `${needleDeg}deg` }] }]}>
                    <View style={[s.needle, { backgroundColor: q.color }]} />
                  </Animated.View>
                  <View style={s.needleHub} />
                </View>
                <Text style={[s.scaleLabel, { left: 6, bottom: 6 }]}>0</Text>
                <Text style={[s.scaleLabel, { right: 2, bottom: 6 }]}>{MAX_SCALE}+</Text>
              </View>

              <View style={s.readingBlock}>
                <View style={s.readingRow}>
                  <Text style={s.readingNum}>
                    {displayMbps > 0 ? fmt(displayMbps) : (downloadMbps !== null ? fmt(downloadMbps) : '0.0')}
                  </Text>
                  <Text style={s.readingUnit}>Mbps</Text>
                </View>
                <View style={[s.qualityChip, { backgroundColor: q.color + '18', borderColor: q.color + '55' }]}>
                  <Text style={[s.qualityText, { color: q.color }]}>
                    {phase === 'idle' ? 'Ready' : isTesting ? 'Testing…' : phase === 'error' ? 'Test Failed' : `Download Speed · ${q.label}`}
                  </Text>
                </View>
                {testedHost && phase !== 'idle' && (
                  <Text style={s.targetText}>Target: {testedHost}</Text>
                )}
              </View>
            </View>

            {/* Mini stats row */}
            <View style={s.statsRow}>
              <StatCard label="Latency PING" value={ping !== null ? `${ping.toFixed(0)}` : null} unit="ms" pending={phase === 'ping'} />
              <StatCard label="Jitter JITTER" value={jitter !== null ? `${jitter.toFixed(0)}` : null} unit="ms" pending={phase === 'ping'} />
              <StatCard label="Upload UPLOAD" value={uploadMbps !== null ? fmt(uploadMbps) : null} unit="Mbps" pending={phase === 'upload'} />
            </View>

            {/* Error */}
            {phase === 'error' && (
              <View style={s.errorBox}>
                <Text style={s.errorText}>⚠️ {errMsg}</Text>
              </View>
            )}

            {/* History */}
            {history.length > 0 && (
              <View style={s.historyCard}>
                <Text style={s.historyTitle}>RECENT RECORDS</Text>
                {history.map((h, i) => (
                  <View key={i} style={[s.historyRow, i === history.length - 1 && { borderBottomWidth: 0 }]}>
                    <View style={{ flex: 1 }}>
                      <Text style={s.historyTime}>{h.time}</Text>
                      <Text style={s.historyHost} numberOfLines={1}>{h.host}</Text>
                    </View>
                    <View style={s.historyMetrics}>
                      <Text style={s.historyMetric}>↓ {fmt(h.down)}</Text>
                      <Text style={s.historyMetric}>↑ {fmt(h.up)}</Text>
                      <Text style={s.historyMetric}>{h.ping.toFixed(0)}ms</Text>
                    </View>
                  </View>
                ))}
              </View>
            )}

            {/* CTA */}
            <TouchableOpacity
              style={[s.primaryBtn, isTesting && s.primaryBtnDisabled]}
              onPress={runTest}
              activeOpacity={0.88}
              disabled={isTesting}
            >
              {isTesting && <ActivityIndicator color={DS.goldBright} style={{ marginRight: 8 }} />}
              <Text style={s.primaryBtnText}>{btnLabel}</Text>
            </TouchableOpacity>

            <Text style={s.footnote}>Download/latency based on your target URL · Upload measured via Cloudflare reference node</Text>

          </ScrollView>
        </KeyboardAvoidingView>
      </ImageBackground>
    </SafeAreaView >
  );
}

const StatCard = ({ label, value, unit, pending }: { label: string; value: string | null; unit: string; pending: boolean }) => (
  <View style={s.statCard}>
    <Text style={s.statLabel}>{label}</Text>
    {pending ? (
      <ActivityIndicator size="small" color={DS.gold} style={{ marginTop: 6 }} />
    ) : (
      <View style={s.statValueRow}>
        <Text style={s.statValue}>{value ?? '—'}</Text>
        {value !== null && <Text style={s.statUnit}>{unit}</Text>}
      </View>
    )}
  </View>
);

// ── Styles ─────────────────────────────────────────────────────────────────────
const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: DS.bg },
  root: { alignItems: 'center', paddingHorizontal: 18, paddingTop: 12, paddingBottom: 28 },

  header: { width: '100%', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: 16 },
  eyebrow: { fontSize: 9, color: DS.gold, letterSpacing: 5, fontWeight: '700', fontFamily: 'monospace' },
  title: { fontSize: 28, color: DS.ink, fontWeight: '800', letterSpacing: -0.4, marginTop: 2 },
  liveBadge: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: DS.surface, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7, borderWidth: 1, borderColor: DS.border, ...DS.shadowSm },
  liveDot: { width: 7, height: 7, borderRadius: 3.5, backgroundColor: DS.inkLight },
  liveText: { fontSize: 11, color: DS.inkMid, fontFamily: 'monospace', fontWeight: '700' },

  urlCard: { width: '100%', backgroundColor: DS.surface, borderRadius: 18, padding: 14, borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.92)', ...DS.shadowSm, marginBottom: 14 },
  urlLabel: { fontSize: 10, color: DS.muted, fontFamily: 'monospace', letterSpacing: 2, marginBottom: 8, fontWeight: '700' },
  urlInputRow: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: DS.bg, borderRadius: 12, paddingHorizontal: 12, height: 46, borderWidth: 1.5, borderColor: DS.border },
  urlInputRowError: { borderColor: DS.red, backgroundColor: DS.redFaint },
  urlPrefix: { fontSize: 14 },
  urlInput: { flex: 1, fontSize: 15, color: DS.ink, fontFamily: 'monospace', padding: 0 },
  urlClear: { fontSize: 14, color: DS.muted, paddingHorizontal: 4 },
  urlErrorText: { fontSize: 11, color: DS.red, fontFamily: 'monospace', marginTop: 8 },
  exampleRow: { flexDirection: 'row', gap: 8, marginTop: 10, flexWrap: 'wrap' },
  exampleChip: { backgroundColor: DS.goldFaint, borderRadius: 999, paddingHorizontal: 11, paddingVertical: 5, borderWidth: 1, borderColor: DS.borderGold },
  exampleChipText: { fontSize: 11, color: DS.gold, fontFamily: 'monospace', fontWeight: '700' },

  gaugeCard: { width: '100%', backgroundColor: DS.surface, borderRadius: 28, paddingVertical: 22, paddingHorizontal: 20, alignItems: 'center', borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.92)', ...DS.shadow, marginBottom: 14 },
  gauge: { width: GAUGE_R * 2, height: GAUGE_R * 2, position: 'relative' },
  needlePivot: { position: 'absolute', width: 3, height: 3, alignItems: 'center' },
  needleWrap: { alignItems: 'center', transformOrigin: '50% 100%' as any },
  needle: { width: 3.5, height: GAUGE_R - 22, borderRadius: 2 },
  needleHub: { position: 'absolute', top: -7, left: -7, width: 14, height: 14, borderRadius: 7, backgroundColor: DS.ink, borderWidth: 2, borderColor: DS.goldBright },
  scaleLabel: { position: 'absolute', fontSize: 10, color: DS.muted, fontFamily: 'monospace' },

  readingBlock: { alignItems: 'center', marginTop: -10, gap: 7 },
  readingRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 6 },
  readingNum: { fontSize: 48, color: DS.ink, fontWeight: '800', fontFamily: 'monospace', letterSpacing: -1 },
  readingUnit: { fontSize: 15, color: DS.muted, fontFamily: 'monospace', marginBottom: 7 },
  qualityChip: { borderRadius: 999, borderWidth: 1.5, paddingHorizontal: 14, paddingVertical: 6 },
  qualityText: { fontSize: 12, fontWeight: '700', fontFamily: 'monospace' },
  targetText: { fontSize: 11, color: DS.muted, fontFamily: 'monospace', marginTop: 2 },

  statsRow: { width: '100%', flexDirection: 'row', gap: 10, marginBottom: 14 },
  statCard: { flex: 1, backgroundColor: DS.surface, borderRadius: 16, paddingVertical: 14, paddingHorizontal: 10, alignItems: 'center', borderWidth: 1, borderColor: DS.border, ...DS.shadowSm, minHeight: 74, justifyContent: 'center' },
  statLabel: { fontSize: 9, color: DS.muted, fontFamily: 'monospace', letterSpacing: 1, marginBottom: 4, textAlign: 'center' },
  statValueRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 3 },
  statValue: { fontSize: 20, color: DS.ink, fontWeight: '800', fontFamily: 'monospace' },
  statUnit: { fontSize: 10, color: DS.muted, fontFamily: 'monospace', marginBottom: 2 },

  errorBox: { width: '100%', backgroundColor: DS.redFaint, borderRadius: 14, borderWidth: 1, borderColor: 'rgba(184,48,48,0.25)', padding: 14, marginBottom: 14 },
  errorText: { fontSize: 13, color: DS.red, fontFamily: 'monospace', textAlign: 'center' },

  historyCard: { width: '100%', backgroundColor: DS.surface, borderRadius: 18, padding: 16, borderWidth: 1, borderColor: DS.border, ...DS.shadowSm, marginBottom: 18 },
  historyTitle: { fontSize: 11, color: DS.muted, fontFamily: 'monospace', letterSpacing: 2, marginBottom: 8, fontWeight: '700' },
  historyRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: DS.border, gap: 10 },
  historyTime: { fontSize: 11, color: DS.muted, fontFamily: 'monospace' },
  historyHost: { fontSize: 12, color: DS.ink, fontFamily: 'monospace', fontWeight: '700', marginTop: 1 },
  historyMetrics: { flexDirection: 'row', gap: 10 },
  historyMetric: { fontSize: 11, color: DS.ink, fontFamily: 'monospace', fontWeight: '700' },

  primaryBtn: { width: '100%', flexDirection: 'row', backgroundColor: DS.ink, borderRadius: 999, paddingVertical: 16, alignItems: 'center', justifyContent: 'center', ...DS.shadow },
  primaryBtnDisabled: { opacity: 0.85 },
  primaryBtnText: { color: DS.goldBright, fontSize: 16, fontWeight: '700', fontFamily: 'monospace', letterSpacing: 1 },
  footnote: { fontSize: 10, color: DS.muted, fontFamily: 'monospace', marginTop: 12, textAlign: 'center', lineHeight: 15 },
  gameArea: {
    flex: 1,
    paddingHorizontal: 12,
    paddingVertical: 16,
    backgroundColor: '#ffffff',
    opacity: 0.9
  },
});