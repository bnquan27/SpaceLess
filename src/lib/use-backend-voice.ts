import { useEffect, useRef, useState } from 'react';
import type { Room, Participant, LocalVideoTrack, RemoteVideoTrack } from 'livekit-client';
import { ApiError, type ApiClient, type ApiEvent, type Bootstrap } from './api';
import type { ScreenShareSession } from '@/components/ui/workspace/types';
import { observeLocalSpeech } from './local-speaking';
import { VoiceRoomCollaboration, voiceEventTopic, voicePacketLimit, voiceSnapshotLimit, voiceSnapshotTopic } from './voice-collaboration';
import { VoiceJoinSound } from './voice-join-sound';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { loadDevicePermissions, mayRequestDevice, useDevicePermissions, type MediaDevice as Device } from './device-permissions';
import { screenShareProfiles, type CaptureSource, type ScreenShareQuality } from './desktop-screen-capture';
import { screenShareH264Preference } from './screen-share-h264';
import { keepScreenShareResponsive } from './screen-share-pacing';

const voiceCertificateAlgorithm: EcKeyGenParams = { name: 'ECDSA', namedCurve: 'P-256' };
const certificatePreparationRetryMs = 5_000;
const voiceDisconnectedMessage = 'Phòng thoại đã ngắt kết nối. Vui lòng tham gia lại.';

type CertificateState =
  | { kind: 'preparing'; retryAfter: number; refillRequested: boolean }
  | { kind: 'ready'; certificate: RTCCertificate };
type CertificatePreparation = { state?: CertificateState; timer?: number };

function prepareCertificate(preparation: CertificatePreparation) {
  if (preparation.timer !== undefined) return;
  const state = preparation.state;
  if (state?.kind === 'ready' && state.certificate.expires > Date.now()) return;
  if (state?.kind === 'preparing' && state.retryAfter > performance.now()) {
    state.refillRequested = true;
    return;
  }

  // WebView2 can initialize WebRTC synchronously. Schedule this outside the join transition.
  preparation.state = undefined;
  preparation.timer = window.setTimeout(() => {
    preparation.timer = undefined;
    const attempt: CertificateState = { kind: 'preparing', retryAfter: performance.now() + certificatePreparationRetryMs, refillRequested: false };
    preparation.state = attempt;
    void Promise.resolve().then(() => RTCPeerConnection.generateCertificate(voiceCertificateAlgorithm)).then(
      certificate => { if (preparation.state === attempt) preparation.state = { kind: 'ready', certificate }; },
      () => {
        if (preparation.state !== attempt) return;
        preparation.state = undefined;
        if (attempt.refillRequested) prepareCertificate(preparation);
      },
    );
  }, 0);
}

function takeCertificate(preparation: CertificatePreparation | undefined) {
  const state = preparation?.state;
  if (!preparation || state?.kind !== 'ready') return;
  preparation.state = undefined;
  return state.certificate.expires > Date.now() ? state.certificate : undefined;
}

export type VoiceConnection = { kind: 'idle' } | { kind: 'joining' | 'connected' | 'reconnecting'; roomId: string };
type JoinIntent = { roomId: string };
type VoiceGrant = { voice_session_id: string; livekit_url: string; livekit_token: string };
type NativeShare = {
  id: string;
  roomId: string;
  cancelled: boolean;
  timer?: number;
  dispose?: Promise<void>;
};
const screenOwner = (identity: string) => /^voice-(\d+)-screen$/.test(identity) ? identity.slice(0, -7) : undefined;
type NativeStatus =
  | { state: 'starting' }
  | { state: 'sharing'; audio_failed: boolean }
  | { state: 'stopped'; error: string | null };
type ActiveVoice = { roomId: string; sessionId: string; live: Room; screenH264: ReturnType<typeof screenShareH264Preference>; intent: JoinIntent; audio: Set<HTMLMediaElement>; dispose: () => void; disconnect: () => Promise<void>; revoke: () => Promise<void> };
type DeviceNotice = { device: Device; message: string; settings?: boolean };
export type VoiceParticipant = { id: string; init: string; name: string; badge: string; speaking: boolean; sub: string; isLocal: boolean; cameraTrack: LocalVideoTrack | RemoteVideoTrack | null };
export function useBackendVoice(api: ApiClient, data: Bootstrap | null, subscribe: (listener: (event: ApiEvent) => void) => () => void, report: (error: unknown) => void, nicknames:Record<string,string>={}) {
  const devicePermissions = useDevicePermissions();
  const active = useRef<ActiveVoice | null>(null);
  const native = useRef<NativeShare | null>(null);
  const [nativeScreenRoom, setNativeScreenRoom] = useState("");
  const [nativeScreenAvailable, setNativeScreenAvailable] = useState(false);
  useEffect(() => {
    if (!isTauri() || !/Windows/i.test(navigator.userAgent)) return;
    let mounted = true;
    void invoke("native_screen_available").then(value => {
      if (mounted) setNativeScreenAvailable(value === true);
    }).catch(() => {});
    return () => { mounted = false; };
  }, []);
  const intent = useRef<JoinIntent | null>(null);
  const transitions = useRef(Promise.resolve());
  const certificatePreparation = useRef<CertificatePreparation | undefined>(undefined);
  const sound = useRef(new VoiceJoinSound());
  const latest = useRef({ data, report }); latest.current = { data, report };
  const [connection, setConnection] = useState<VoiceConnection>({ kind: 'idle' });
  const connectionRef = useRef(connection);
  const changeConnection = (next: VoiceConnection) => { connectionRef.current = next; setConnection(next); };
  const roomId = connection.kind === 'idle' ? '' : connection.roomId;
  const connected = connection.kind === 'connected';
  const busy = connection.kind === 'joining';
  const [micMuted, setMicMuted] = useState(true);
  const preferredMicEnabled=useRef(false);
  const [cameraOn, setCameraOn] = useState(false);
  const pendingDevice = useRef(new Map<Device, ActiveVoice>());
  const [deviceBusy, setDeviceBusy] = useState<Partial<Record<Device, boolean>>>({});
  const [deviceNotice, setDeviceNotice] = useState<DeviceNotice>();
  const [deafened, setDeafened] = useState(false);
  const audioMuted = useRef(false);
  const [shares, setShares] = useState<ScreenShareSession[]>([]);
  const [participants, setParticipants] = useState<VoiceParticipant[]>([]);
  const userVolumes=useRef(new Map<string,number>());
  const mediaIdentity=(id:string)=>{if(active.current?.live.remoteParticipants.has(id))return id;const state=latest.current.data?.voice_states.find(state=>state.user_id===id);return state?`voice-${state.voice_session_id}`:id};
  const userVolume=(id:string)=>userVolumes.current.get(mediaIdentity(id))??100;
  const setUserVolume=(id:string,volume:number)=>{const identity=mediaIdentity(id),value=Math.max(0,Math.min(200,volume));userVolumes.current.set(identity,value);active.current?.live.remoteParticipants.get(identity)?.setVolume(value/100)};
  const [collaboration, setCollaboration] = useState<VoiceRoomCollaboration>();
  useEffect(() => {
    if (!data || !isTauri() || !/Windows/i.test(navigator.userAgent)) return;
    const preparation: CertificatePreparation = {};
    certificatePreparation.current = preparation;
    void import('livekit-client').catch(() => {});
    prepareCertificate(preparation);
    return () => {
      window.clearTimeout(preparation.timer);
      preparation.state = undefined;
      certificatePreparation.current = undefined;
    };
  }, [data?.profile.user_id]);
  const clearMedia = () => { setShares([]); setParticipants([]); setCollaboration(undefined); setMicMuted(!preferredMicEnabled.current); setCameraOn(false); pendingDevice.current.clear(); setDeviceBusy({}); setDeviceNotice(undefined); };
  const rememberMicrophone=()=>{if(active.current&&['connected','reconnecting'].includes(connectionRef.current.kind))preferredMicEnabled.current=active.current.live.localParticipant.isMicrophoneEnabled};
  const queue = (transition: () => Promise<void>) => {
    const pending = transitions.current.then(transition);
    transitions.current = pending.catch(() => {});
    return pending;
  };
  const detach = () => {
    const voice = active.current;
    if (voice) { voice.dispose(); void voice.disconnect().catch(() => {}); }
  };
  function stopNativeScreen() {
    const share = native.current;
    if (!share) return Promise.resolve();
    share.cancelled = true;
    window.clearTimeout(share.timer);
    void invoke('native_screen_stop', { id: share.id }).catch(() => {});
    return share.dispose ??= queue(async () => {
      try { await invoke("native_screen_stop", { id: share.id }); }
      finally {
        if (native.current === share) {
          native.current = null;
          setNativeScreenRoom("");
        }
      }
    });
  }
  function leave() {
    rememberMicrophone();
    void stopNativeScreen().catch(error => latest.current.report(error));
    intent.current = null;
    changeConnection({ kind: 'idle' });
    detach(); clearMedia();
    audioMuted.current = false; setDeafened(false); sound.current.setMuted(false);
    return queue(async () => {
      const voice = active.current;
      if (!voice) return;
      active.current = null;
      try { await voice.revoke(); } catch (error) { latest.current.report(error); }
    });
  }
  useEffect(() => {
    const unsubscribe = subscribe(event => {
      const voice = active.current;
      if (event.type === 'VOICE_STATE_UPDATE' && ['ENDED','REVOKING'].includes(event.data.state || '') &&
          voice?.intent === intent.current && voice?.sessionId === event.data.voice_session_id) {
        void leave();
      }
    });
    return () => {
      unsubscribe(); intent.current = null; detach(); sound.current.dispose();
      void stopNativeScreen().catch(() => {});
      void queue(async () => {
        const voice = active.current; active.current = null; if (voice) await voice.revoke().catch(() => {});
      });
    };
  }, [api, subscribe]);
  function join(target: string) {
    sound.current.unlock();
    if (intent.current?.roomId === target) return transitions.current;
    rememberMicrophone();
    void stopNativeScreen().catch(error => latest.current.report(error));
    const request = { roomId: target };
    intent.current = request;
    changeConnection({ kind: 'joining', roomId: target });
    detach(); clearMedia();
    return queue(async () => {
      if (intent.current !== request) return;
      const preparation = certificatePreparation.current;
      let previous = active.current;
      active.current = null;
      let issued: ActiveVoice | null = null;
      let revokeGrant: (() => Promise<void>) | undefined;
      try {
        const sdk = await import('livekit-client');
        if (intent.current !== request) return;
        const grant = await api.request<VoiceGrant>(`/rooms/${target}/voice/join`, 'POST');
        // The join endpoint revokes the previous identity before issuing this grant.
        previous = null;
        let deleting: Promise<void> | undefined;
        const deleteGrant = () => deleting ??= api.request<void>(`/rooms/${target}/voice/leave?voice_session_id=${grant.voice_session_id}`, 'DELETE');
        revokeGrant = deleteGrant;
        if (intent.current !== request) { await revokeGrant(); return; }
        const live = new sdk.Room({
          adaptiveStream: true,
          dynacast: true,
          dataStream: { maxPayloadByteLength: voiceSnapshotLimit, maxOpenStreamsPerParticipant: 4 },
        });
        const screenH264 = screenShareH264Preference(live);
        const collaborationLifetime = new AbortController();
        const encoder = new TextEncoder();
        const decoder = new TextDecoder();
        const currentSession = () => active.current === issued && intent.current === request;
        const roomCollaboration = new VoiceRoomCollaboration(latest.current.data?.profile.full_name || 'Bạn', {
          send: async (data, reliable) => {
            if (!currentSession()) throw new Error('Phòng thoại đã thay đổi.');
            await live.localParticipant.publishData(encoder.encode(data), { reliable, topic: voiceEventTopic });
          },
          sendSnapshot: async (data, identity) => {
            if (!currentSession()) return;
            await live.localParticipant.sendText(data, { destinationIdentities: identity ? [identity] : undefined, topic: voiceSnapshotTopic, compress: false });
          },
        });
        const audio = new Set<HTMLMediaElement>();
        let stopSpeaking = () => {};
        let disposed = false;
        let disconnecting: Promise<void> | undefined;
        let revoking: Promise<void> | undefined;
        const dispose = () => {
          if (disposed) return;
          disposed = true;
          stopSpeaking();
          screenH264.dispose();
          audio.forEach(element => element.remove()); audio.clear();
          collaborationLifetime.abort();
          roomCollaboration.dispose();
        };
        const disconnect = () => disconnecting ??= live.disconnect();
        const revoke = () => revoking ??= (async () => { dispose(); try { await disconnect(); } finally { await deleteGrant(); } })();
        issued = { roomId: target, sessionId: grant.voice_session_id, live, screenH264, intent: request, audio, dispose, disconnect, revoke };
        active.current = issued;
        const nameOf = (person: Participant) => {
          const snapshot = latest.current.data;
          if (person === live.localParticipant) return snapshot?.profile.full_name || 'Bạn';
          const state = snapshot?.voice_states.find(state => person.identity === `voice-${state.voice_session_id}`);
          return snapshot?.friends.find(friend => friend.user_id === state?.user_id)?.full_name || snapshot?.channels.flatMap(channel => channel.members).find(member => member.user_id === state?.user_id)?.full_name || 'Người tham gia';
        };
        const syncCollaboration = () => {
          roomCollaboration.setPublishAllowed(live.localParticipant.permissions?.canPublishData !== false);
          // The room can be connected before LiveKit forwards this participant's data.
          void live.localParticipant.waitUntilActive().then(() => {
            if (currentSession()) roomCollaboration.requestSync();
          });
        };
        live.on(sdk.RoomEvent.DataReceived, (payload, participant, _kind, topic) => {
          if (!currentSession() || topic !== voiceEventTopic || !participant || payload.byteLength > voicePacketLimit) return;
          roomCollaboration.receive(decoder.decode(payload), { id: participant.identity, name: nameOf(participant) });
        });
        live.registerTextStreamHandler(voiceSnapshotTopic, async reader => {
          if (!currentSession()) return;
          try {
            const signal = AbortSignal.any([collaborationLifetime.signal, AbortSignal.timeout(15000)]);
            const snapshot = await reader.readAll({ signal });
            if (currentSession()) roomCollaboration.receiveSnapshot(snapshot);
          } catch {
            return;
          }
        });
        live.on(sdk.RoomEvent.ParticipantDisconnected, participant => { if (currentSession()) roomCollaboration.removePeer(participant.identity); });
        let localSpeaking = false;
        let measuredTrack: MediaStreamTrack | undefined;
        let stopMeter = () => {};
        const streams = new WeakMap<MediaStreamTrack, MediaStream>();
        const streamFor = (track: MediaStreamTrack) => { let stream = streams.get(track); if (!stream) { stream = new MediaStream([track]); streams.set(track, stream); } return stream; };
        const speakingOf = (person: Participant) => person.isMicrophoneEnabled && (person === live.localParticipant && measuredTrack ? localSpeaking : person.isSpeaking);
        const updateSpeaking = () => {
          if (!currentSession()) return;
          setParticipants(previous => previous.map(person => {
            const participant = person.isLocal ? live.localParticipant : live.remoteParticipants.get(person.id);
            const speaking = participant ? speakingOf(participant) : false;
            return speaking === person.speaking ? person : { ...person, speaking, badge: speaking ? 'Đang nói' : participant?.isMicrophoneEnabled ? 'Mic đang bật' : 'Đã tắt mic' };
          }));
        };
        const syncMeter = () => {
          const publication = live.localParticipant.getTrackPublication(sdk.Track.Source.Microphone);
          const track = publication?.audioTrack;
          const next = track && !publication.isMuted ? track.mediaStreamTrack : undefined;
          if (next === measuredTrack) return;
          stopMeter(); measuredTrack = undefined; localSpeaking = false;
          if (!next) return;
          try {
            measuredTrack = next;
            stopMeter = observeLocalSpeech(next, speaking => {
              if (currentSession() && measuredTrack === next) { localSpeaking = speaking; updateSpeaking(); }
            }, () => {
              if (currentSession() && measuredTrack === next) { measuredTrack = undefined; localSpeaking = false; updateSpeaking(); }
            });
          } catch { measuredTrack = undefined; }
        };
        const observed = new Set<Participant>();
        const update = () => {
          if (!currentSession()) return;
          const mediaParticipants = [live.localParticipant, ...live.remoteParticipants.values()];
          const people = mediaParticipants.filter(person => !screenOwner(person.identity));
          for (const person of observed) if (!people.some(current => current === person)) { person.off(sdk.ParticipantEvent.IsSpeakingChanged, updateSpeaking); observed.delete(person); }
          for (const person of people) if (!observed.has(person)) { person.on(sdk.ParticipantEvent.IsSpeakingChanged, updateSpeaking); observed.add(person); }
          syncMeter();
          setParticipants(people.map(person => { const camera = person.getTrackPublication(sdk.Track.Source.Camera); return {id:person.identity,init:nameOf(person).split(/\s+/).slice(-2).map(part => Array.from(part)[0]).join(''),name:nameOf(person),speaking:speakingOf(person),badge:speakingOf(person) ? 'Đang nói' : person.isMicrophoneEnabled ? 'Mic đang bật' : 'Đã tắt mic',sub:person === live.localParticipant ? 'Bạn' : '',isLocal:person === live.localParticipant,cameraTrack:camera && !camera.isMuted ? camera.videoTrack ?? null : null}; }));
          setMicMuted(!live.localParticipant.isMicrophoneEnabled); setCameraOn(live.localParticipant.isCameraEnabled);
          setShares(mediaParticipants.flatMap(person => {
            const ownerId = screenOwner(person.identity) ?? person.identity;
            const owner = people.find(candidate => candidate.identity === ownerId);
            const publication = person.getTrackPublication(sdk.Track.Source.ScreenShare);
            const videoTrack = publication?.videoTrack;
            const video = videoTrack?.mediaStreamTrack;
            if (!owner || video?.readyState !== 'live' || publication?.isMuted) return [];
            const isLocal = owner === live.localParticipant;
            const screenAudio = person.getTrackPublication(sdk.Track.Source.ScreenShareAudio)?.audioTrack;
            const audioTrack = !isLocal && screenAudio instanceof sdk.RemoteAudioTrack ? screenAudio : undefined;
            return [{owner:nameOf(owner),participantId:ownerId,isLocal,stream:streamFor(video),videoTrack,audioTrack}];
          }));
        };
        stopSpeaking = () => { stopMeter(); observed.forEach(person => person.off(sdk.ParticipantEvent.IsSpeakingChanged, updateSpeaking)); observed.clear(); };
        live.on(sdk.RoomEvent.TrackSubscribed, (track, publication, participant) => {
          if (!currentSession()) return;
          const ownScreenAudio = publication.source === sdk.Track.Source.ScreenShareAudio
            && screenOwner(participant.identity) === live.localParticipant.identity;
          if (track.kind === sdk.Track.Kind.Audio && !ownScreenAudio) {
            const element = track.attach();
            element.style.display = 'none';
            element.muted = audioMuted.current;
            document.body.appendChild(element);
            audio.add(element);
            participant.setVolume(userVolume(participant.identity)/100);
          }
          update();
        });
        live.on(sdk.RoomEvent.TrackUnsubscribed, track => {
          if (!currentSession()) return;
          if (track.kind === sdk.Track.Kind.Audio) track.detach().forEach(element => { audio.delete(element); element.remove(); });
          // LiveKit emits TrackUnsubscribed before clearing the publication's track.
          queueMicrotask(update);
        });
        const knownParticipants = new Set<string>();
        let established = false;
        const rememberParticipants = () => live.remoteParticipants.forEach(person => knownParticipants.add(person.identity));
        live.on(sdk.RoomEvent.ParticipantConnected, participant => {
          if (!currentSession()) return;
          if (screenOwner(participant.identity)) { update(); return; }
          const known = knownParticipants.has(participant.identity);
          knownParticipants.add(participant.identity);
          if (!known && connectionRef.current.kind === 'connected') sound.current.play();
          update();
        });
        [sdk.RoomEvent.LocalTrackPublished,sdk.RoomEvent.LocalTrackUnpublished,sdk.RoomEvent.TrackUnpublished,sdk.RoomEvent.ParticipantDisconnected,sdk.RoomEvent.TrackMuted,sdk.RoomEvent.TrackUnmuted].forEach(event => live.on(event,update));
        live.on(sdk.RoomEvent.ActiveSpeakersChanged, updateSpeaking);
        live.on(sdk.RoomEvent.Disconnected, () => { if (currentSession() && established) { void leave(); latest.current.report(new Error(voiceDisconnectedMessage)); } });
        live.on(sdk.RoomEvent.Reconnecting, () => { if (currentSession()) changeConnection({ kind: 'reconnecting', roomId: target }); });
        live.on(sdk.RoomEvent.Reconnected, () => { if (currentSession()) { rememberParticipants(); changeConnection({ kind: 'connected', roomId: target }); syncCollaboration(); update(); } });
        try {
          if (!currentSession()) { await issued.revoke(); if (active.current === issued) active.current = null; return; }
          const prepared = preparation === certificatePreparation.current ? takeCertificate(preparation) : undefined;
          await live.connect(grant.livekit_url, grant.livekit_token, prepared ? { rtcConfig: { certificates: [prepared] } } : undefined);
        } catch (error) {
          let message = 'Không thể kết nối phòng thoại. Hãy kiểm tra mạng rồi thử tham gia lại.';
          if (error instanceof sdk.ConnectionError) {
            switch (error.reason) {
              case sdk.ConnectionErrorReason.NotAllowed:
                message = 'Máy chủ media từ chối quyền tham gia phòng thoại. Hãy thử tham gia lại để nhận quyền mới.';
                break;
              case sdk.ConnectionErrorReason.Timeout:
                message = 'Kết nối phòng thoại hết thời gian chờ. Hãy kiểm tra mạng hoặc VPN rồi thử tham gia lại.';
                break;
              case sdk.ConnectionErrorReason.ServerUnreachable:
              case sdk.ConnectionErrorReason.WebSocket:
                message = 'Không thể liên lạc máy chủ media. Hãy kiểm tra mạng, VPN hoặc tường lửa rồi thử tham gia lại.';
                break;
              case sdk.ConnectionErrorReason.ServiceNotFound:
                message = 'Không tìm thấy dịch vụ media. Hãy kiểm tra cấu hình máy chủ LiveKit.';
                break;
            }
          }
          const reason = error instanceof sdk.ConnectionError ? sdk.ConnectionErrorReason[error.reason] : undefined;
          throw new Error(message, { cause: { code: 'LIVEKIT_CONNECT', reason: typeof reason === 'string' ? reason : 'UNKNOWN' } });
        }
        if (!currentSession()) { await issued.revoke(); if (active.current === issued) active.current = null; return; }
        if (live.state === sdk.ConnectionState.Disconnected) throw new Error(voiceDisconnectedMessage);
        if(preferredMicEnabled.current){
          try {
            await loadDevicePermissions();
            if(!mayRequestDevice('microphone'))throw new Error('Quyền microphone đang tắt.');
            if(isTauri())await invoke('prepare_media_permissions');
            if(currentSession()&&mayRequestDevice('microphone'))await live.localParticipant.setMicrophoneEnabled(true);
          }catch{
            if(currentSession()){
              preferredMicEnabled.current=false;
              await live.localParticipant.setMicrophoneEnabled(false).catch(()=>{});
              setDeviceNotice({device:'microphone',message:'Chưa bật lại được micro. Micro đang tắt; hãy kiểm tra thiết bị và quyền ứng dụng rồi bật lại.',settings:isTauri()});
            }
          }
        }
        if(!currentSession()){await issued.revoke();if(active.current===issued)active.current=null;return}
        established = true;
        rememberParticipants();
        changeConnection({ kind: 'connected', roomId: target });
        setCollaboration(roomCollaboration); syncCollaboration(); update(); sound.current.play();
      } catch (error) {
        if (issued && active.current === issued) active.current = null;
        if (intent.current === request) { intent.current = null; changeConnection({ kind: 'idle' }); clearMedia(); latest.current.report(error instanceof ApiError && error.code === 'UNAVAILABLE' ? new Error('Dịch vụ hiện chưa thể xử lý yêu cầu tham gia phòng thoại. Vui lòng thử lại.', { cause: { code: error.code, status: error.status } }) : error); }
        if (issued) await issued.revoke().catch(() => {});
        else if (revokeGrant) await revokeGrant().catch(() => {});
      } finally {
        if (previous) try { await previous.revoke(); } catch (error) { latest.current.report(error); }
        if (preparation && certificatePreparation.current === preparation) prepareCertificate(preparation);
      }
    });
  }
  async function releaseDevice(voice: ActiveVoice, device: Device) {
    const local = voice.live.localParticipant;
    const publication = [...local.trackPublications.values()].find(track => track.source === device);
    if (!publication?.track) return;
    const track = publication.track;
    track.stop();
    await local.unpublishTrack(track, true);
  }

  useEffect(() => {
    const voice = active.current;
    if (!voice || intent.current !== voice.intent || devicePermissions.status !== 'ready') return;
    for (const device of ['microphone', 'camera'] as const) {
      if (devicePermissions.policy[device]) continue;
      void releaseDevice(voice, device).catch(latest.current.report);
      if (device === 'microphone') {preferredMicEnabled.current=false;setMicMuted(true);}
      else setCameraOn(false);
    }
  }, [devicePermissions]);

  async function toggleDevice(device: Device) {
    const voice = active.current;
    if (!voice || connectionRef.current.kind !== 'connected' || intent.current !== voice.intent || pendingDevice.current.has(device)) return;
    pendingDevice.current.set(device, voice);
    setDeviceBusy(previous => ({ ...previous, [device]: true }));
    setDeviceNotice(undefined);
    const local = voice.live.localParticipant;
    const enabled = device === 'microphone' ? local.isMicrophoneEnabled : local.isCameraEnabled;
    try {
      if (!enabled) {
        await loadDevicePermissions();
        if (active.current !== voice || intent.current !== voice.intent) return;
        if (!mayRequestDevice(device)) throw 'SpaceLess không thể yêu cầu thiết bị. Hãy kiểm tra Cài đặt → Quyền ứng dụng.';
        if (isTauri()) await invoke('prepare_media_permissions');
      }
      if (active.current !== voice || intent.current !== voice.intent) return;
      if (!enabled && !mayRequestDevice(device)) return;
      if (device === 'microphone') await local.setMicrophoneEnabled(!enabled);
      else await local.setCameraEnabled(!enabled);
      if (active.current !== voice || intent.current !== voice.intent || (!enabled && !mayRequestDevice(device))) {
        if (!enabled) await releaseDevice(voice, device);
        return;
      }
      setMicMuted(!local.isMicrophoneEnabled);
      if(device==='microphone')preferredMicEnabled.current=local.isMicrophoneEnabled;
      setCameraOn(local.isCameraEnabled);
    } catch (error) {
      if (active.current !== voice || intent.current !== voice.intent) return;
      const label = device === 'microphone' ? 'micro' : 'camera';
      const name = error instanceof Error ? error.name : '';
      const message = typeof error === 'string' ? error
        : name === 'NotAllowedError' ? `Quyền ${label} bị từ chối. Hãy kiểm tra cài đặt quyền thiết bị.`
        : name === 'NotFoundError' ? `Không tìm thấy ${label}. Hãy kiểm tra kết nối thiết bị.`
        : name === 'NotReadableError' ? `Không thể mở ${label}. Thiết bị có thể đang được ứng dụng khác sử dụng.`
        : `Không thể ${enabled ? 'tắt' : 'bật'} ${label}. Vui lòng thử lại.`;
      setDeviceNotice({ device, message, settings: name === 'NotAllowedError' && isTauri() && /Windows/i.test(navigator.userAgent) });
    } finally {
      if (pendingDevice.current.get(device) === voice) {
        pendingDevice.current.delete(device);
        setDeviceBusy(previous => ({ ...previous, [device]: false }));
      }
    }
  }
  async function openDeviceSettings(device: Device) {
    const voice = active.current;
    try { await invoke('open_media_settings', { device }); }
    catch { if (voice && active.current === voice && intent.current === voice.intent) setDeviceNotice({ device, message: 'Không mở được Cài đặt Windows. Hãy mở Quyền riêng tư và bảo mật trong Cài đặt.' }); }
  }
  function publishNativeScreen(room: string, source: CaptureSource, signal: AbortSignal, quality: ScreenShareQuality, shareAudio: boolean) {
    signal.throwIfAborted();
    const voice = active.current;
    if (voice?.roomId !== room || voice.live.state !== 'connected' || intent.current !== voice.intent) {
      throw new Error("Hãy tham gia phòng thoại trước khi chia sẻ màn hình.");
    }
    if (native.current) throw new Error("Đang có một phiên chia sẻ màn hình.");
    const share: NativeShare = { id: crypto.randomUUID(), roomId: room, cancelled: false };
    native.current = share;
    setNativeScreenRoom(room);
    const abort = () => {
      share.cancelled = true;
      void invoke("native_screen_stop", { id: share.id }).catch(() => {});
    };
    const check = () => {
      signal.throwIfAborted();
      if (share.cancelled || active.current !== voice || intent.current !== voice.intent) {
        throw new Error("Phòng thoại đã thay đổi.");
      }
    };
    signal.addEventListener('abort', abort, { once: true });
    return queue(async () => {
      try {
        const { Track } = await import('livekit-client');
        check();
        if (voice.live.localParticipant.getTrackPublication(Track.Source.ScreenShare)) {
          throw new Error("Hãy dừng luồng chia sẻ hiện tại trước khi bắt đầu chia sẻ mới.");
        }
        const grant = await api.request<Pick<VoiceGrant, 'livekit_url' | 'livekit_token'>>(`/rooms/${room}/voice/screen?voice_session_id=${voice.sessionId}`, 'POST');
        check();
        await invoke("native_screen_start", { request: {
          id: share.id, sourceId: source.id, quality, shareAudio, url: grant.livekit_url, token: grant.livekit_token,
        } });
        check();
        let audioFailureReported = false;
        const observe = async () => {
          if (native.current !== share || share.cancelled) return;
          try {
            const status = await invoke<NativeStatus>("native_screen_status", { id: share.id });
            if (native.current !== share || share.cancelled) return;
            if (status.state === 'stopped') {
              if (status.error) latest.current.report(new Error(status.error));
              void stopNativeScreen().catch(error => latest.current.report(error));
              return;
            }
            if (status.state === 'sharing' && status.audio_failed && !audioFailureReported) {
              audioFailureReported = true;
              latest.current.report(new Error('Âm thanh nguồn đã dừng. Màn hình vẫn đang được chia sẻ.'));
            }
          } catch (error) {
            if (native.current === share && !share.cancelled) {
              latest.current.report(error);
              void stopNativeScreen().catch(error => latest.current.report(error));
            }
            return;
          }
          share.timer = window.setTimeout(() => { void observe(); }, 750);
        };
        void observe();
      } catch (error) {
        await invoke('native_screen_stop', { id: share.id }).catch(cleanupError => latest.current.report(cleanupError));
        if (native.current === share) {
          native.current = null;
          setNativeScreenRoom("");
        }
        throw error;
      } finally {
        signal.removeEventListener('abort', abort);
      }
    });
  }
  async function listen(muted: boolean) {
    audioMuted.current = muted;
    setDeafened(muted);
    sound.current.setMuted(muted);
    active.current?.audio.forEach(element => { element.muted = muted; });
    if (!muted) { sound.current.unlock(); await active.current?.live.startAudio().catch(error => latest.current.report(error)); }
  }
  async function publishScreen(stream: MediaStream, signal: AbortSignal, quality: ScreenShareQuality) {
    const voice = active.current;
    if (!voice || connectionRef.current.kind !== 'connected') throw new Error('Phòng thoại đã mất kết nối. Hãy tham gia lại rồi chia sẻ màn hình.');
    if (native.current) throw new Error('Đang có một phiên chia sẻ màn hình.');
    const participant = voice.live.localParticipant;
    const video = stream.getVideoTracks()[0];
    const published: MediaStreamTrack[] = [];
    const check = () => {
      signal.throwIfAborted();
      if (active.current !== voice || intent.current !== voice.intent || voice.live.state !== 'connected') throw new Error('Mất kết nối phòng thoại khi đang bắt đầu chia sẻ.');
      if (video?.readyState !== 'live') throw new Error('Nguồn chia sẻ đã dừng. Hãy chọn lại cửa sổ hoặc màn hình.');
    };
    try {
      const { ScreenSharePresets, Track, VideoPreset } = await import('livekit-client');
      for (const track of stream.getTracks()) {
        check();
        if (track.kind === 'video') {
          const profile = screenShareProfiles[quality];
          const { width = profile.width, height = profile.height } = track.getSettings();
          const windowsDesktop = isTauri() && /Windows/i.test(navigator.userAgent);
          const low = new VideoPreset(960, 540, 1_000_000, 30, 'medium');
          const layers = (quality === 'hd' ? [low, ScreenSharePresets.h720fps30] : [low])
            .filter(layer => layer.height < Math.min(width, height));
          const preferH264 = windowsDesktop && typeof RTCRtpSender !== 'undefined'
            && RTCRtpSender.getCapabilities?.('video')?.codecs.some(codec => codec.mimeType.toLowerCase() === 'video/h264');
          if (preferH264) {
            await voice.screenH264.prepare(track, profile);
            check();
          }
          const publication = await participant.publishTrack(track, {
            source: Track.Source.ScreenShare,
            screenShareSimulcastLayers: layers,
            screenShareEncoding: { maxBitrate: profile.bitrate, maxFramerate: profile.frameRate, priority: 'medium' },
            videoCodec: preferH264 ? 'h264' : undefined,
          });
          if (preferH264 && quality === 'hd' && publication.videoTrack) {
            keepScreenShareResponsive(publication.videoTrack, profile.frameRate);
          }
        } else {
          await participant.publishTrack(track, { source: Track.Source.ScreenShareAudio });
        }
        published.push(track);
      }
      check();
    } catch (error) {
      await Promise.allSettled(published.map(track => participant.unpublishTrack(track)));
      throw error;
    }
  }
  async function stopScreen() { try { if (native.current) await stopNativeScreen(); else await active.current?.live.localParticipant.setScreenShareEnabled(false); } catch (error) { latest.current.report(error); } }
  const displayName=(identity:string,isLocal:boolean,fallback:string)=>{
    if(isLocal)return data?.profile.full_name??fallback;
    const id=data?.voice_states.find(state=>identity==='voice-'+state.voice_session_id)?.user_id??identity;
    return nicknames[id]??data?.friends.find(person=>person.user_id===id)?.full_name??data?.channels.flatMap(channel=>channel.members).find(person=>person.user_id===id)?.full_name??fallback;
  };
  const namedParticipants=participants.map(person=>{const name=displayName(person.id,person.isLocal,person.name);return {...person,name,init:name.split(/\s+/).slice(-2).map(part=>Array.from(part)[0]).join('')}});
  const namedShares=shares.map(share=>({...share,owner:displayName(share.participantId??'',share.isLocal,share.owner)}));
  return {connection,roomId,connected,busy,nativeScreenAvailable,nativeScreenRoom,publishNativeScreen,micMuted,cameraOn,deviceBusy,deviceNotice,openDeviceSettings,deafened,shares:namedShares,participants:namedParticipants,collaboration,join,leave,mic: () => toggleDevice('microphone'),camera: () => toggleDevice('camera'),listen,publishScreen,stopScreen,userVolume,setUserVolume};
}
