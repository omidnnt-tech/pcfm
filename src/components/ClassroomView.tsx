import { useState, useEffect, useRef, useCallback } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { io, Socket } from 'socket.io-client';
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  Hand,
  FolderUp,
  PenTool,
  BarChart3,
  Send,
  Lock,
  Unlock,
  Ban,
  LogOut,
  Disc,
  Square,
  Maximize2,
  Minimize2,
  PanelRightClose,
  PanelRightOpen,
  Copy,
  X,
  Plus,
  Check,
  Users,
  MessageSquare,
} from 'lucide-react';
import { apiFetch, getAuthToken } from '../utils/api';
import { WhiteboardStage } from './WhiteboardStage';
import type {
  AuthUser,
  ChatMessage,
  ClassFileRecord,
  PollState,
  ReactionBurst,
  RoomParticipant,
  StageState,
  WbBgType,
  WbStroke,
} from '../types';

interface ClassroomViewProps {
  code: string;
  user: AuthUser;
  onExit: () => void;
  notify: (msg: string, type?: 'info' | 'success' | 'error') => void;
  askConfirm: (title: string, message: string, danger?: boolean) => Promise<boolean>;
}

interface PeerEntry {
  pc: RTCPeerConnection;
  polite: boolean;
  makingOffer: boolean;
  ignoreOffer: boolean;
  name: string;
}

const ICE_SERVERS: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

const QUICK_REACTIONS = ['👏', '👍', '❓', '💡', '🎉'];

export function ClassroomView({ code, user, onExit, notify, askConfirm }: ClassroomViewProps) {
  const socketRef = useRef<Socket | null>(null);
  const [connected, setConnected] = useState(false);

  const [roomTitle, setRoomTitle] = useState('در حال اتصال...');
  const [isHost, setIsHost] = useState(false);
  const [stage, setStage] = useState<StageState>({
    mode: 'whiteboard',
    wbPage: 1,
    wbTotalPages: 1,
    fileId: null,
    filePage: 1,
  });
  const [wbBackgrounds, setWbBackgrounds] = useState<Record<string, WbBgType>>({ 'wb-1': 'plain' });
  const [strokesMap, setStrokesMap] = useState<Record<string, WbStroke[]>>({});
  const [files, setFiles] = useState<ClassFileRecord[]>([]);

  const [participants, setParticipants] = useState<RoomParticipant[]>([]);
  const [chatLockedAll, setChatLockedAll] = useState(false);
  const [mutedChatUserIds, setMutedChatUserIds] = useState<string[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const [poll, setPoll] = useState<PollState | null>(null);
  const [pollModalOpen, setPollModalOpen] = useState(false);
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState<string[]>(['بله', 'خیر']);

  const [reactions, setReactions] = useState<ReactionBurst[]>([]);

  // UI toggles
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [filesModalOpen, setFilesModalOpen] = useState(false);
  const [uploadStatus, setUploadStatus] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const layoutRef = useRef<HTMLDivElement | null>(null);

  // Media / WebRTC states
  const [handRaised, setHandRaised] = useState(false);
  const [micOn, setMicOn] = useState(false);
  const [camOn, setCamOn] = useState(false);
  const localAudioStreamRef = useRef<MediaStream | null>(null);
  const localVideoStreamRef = useRef<MediaStream | null>(null);
  const peersRef = useRef(new Map<string, PeerEntry>());
  const micOnRef = useRef(false);
  const camOnRef = useRef(false);
  const [videoStreams, setVideoStreams] = useState<
    Array<{ id: string; label: string; stream: MediaStream; muted: boolean }>
  >([]);
  const audioContainerRef = useRef<HTMLDivElement | null>(null);

  // Recording states
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recordIntervalRef = useRef<number | null>(null);

  const stageRef = useRef(stage);
  stageRef.current = stage;

  const updateLocalStrokes = useCallback(
    (contextKey: string, updater: (prev: WbStroke[]) => WbStroke[]) => {
      setStrokesMap((prev) => ({
        ...prev,
        [contextKey]: updater(prev[contextKey] || []),
      }));
    },
    []
  );

  // WebRTC Helpers
  const upsertVideoTile = useCallback(
    (id: string, label: string, stream: MediaStream, muted: boolean) => {
      setVideoStreams((prev) => {
        const exists = prev.some((v) => v.id === id);
        if (exists) {
          return prev.map((v) => (v.id === id ? { id, label, stream, muted } : v));
        }
        return [...prev, { id, label, stream, muted }];
      });
    },
    []
  );

  const removeVideoTile = useCallback((id: string) => {
    setVideoStreams((prev) => prev.filter((v) => v.id !== id));
  }, []);

  const attachLocalTracksToPC = useCallback((pc: RTCPeerConnection) => {
    const senders = pc.getSenders();
    const audioTrack =
      micOnRef.current && localAudioStreamRef.current
        ? localAudioStreamRef.current.getAudioTracks()[0]
        : null;
    const videoTrack =
      camOnRef.current && localVideoStreamRef.current
        ? localVideoStreamRef.current.getVideoTracks()[0]
        : null;

    const audioSender = senders.find((s) => s.track?.kind === 'audio');
    if (audioTrack && !audioSender && localAudioStreamRef.current) {
      pc.addTrack(audioTrack, localAudioStreamRef.current);
    } else if (!audioTrack && audioSender) {
      pc.removeTrack(audioSender);
    }

    const videoSender = senders.find((s) => s.track?.kind === 'video');
    if (videoTrack && !videoSender && localVideoStreamRef.current) {
      pc.addTrack(videoTrack, localVideoStreamRef.current);
    } else if (!videoTrack && videoSender) {
      pc.removeTrack(videoSender);
    }
  }, []);

  const closePeer = useCallback(
    (socketId: string) => {
      const peer = peersRef.current.get(socketId);
      if (peer) {
        peer.pc.close();
        peersRef.current.delete(socketId);
      }
      removeVideoTile(socketId);
      const audioEl = document.getElementById(`audio-${socketId}`);
      if (audioEl) audioEl.remove();
    },
    [removeVideoTile]
  );

  const createPeerConnection = useCallback(
    (peerSocketId: string, peerName: string): PeerEntry => {
      const pc = new RTCPeerConnection(ICE_SERVERS);
      const mySid = socketRef.current?.id || '';
      const polite = mySid < peerSocketId;
      const entry: PeerEntry = { pc, polite, makingOffer: false, ignoreOffer: false, name: peerName };
      peersRef.current.set(peerSocketId, entry);

      attachLocalTracksToPC(pc);

      pc.onicecandidate = ({ candidate }) => {
        if (candidate) {
          socketRef.current?.emit('webrtc:signal', {
            targetSocketId: peerSocketId,
            data: { candidate },
          });
        }
      };

      pc.onnegotiationneeded = async () => {
        try {
          entry.makingOffer = true;
          await pc.setLocalDescription();
          socketRef.current?.emit('webrtc:signal', {
            targetSocketId: peerSocketId,
            data: { description: pc.localDescription },
          });
        } catch (err) {
          console.error(err);
        } finally {
          entry.makingOffer = false;
        }
      };

      pc.ontrack = ({ track, streams }) => {
        const stream = streams[0] || new MediaStream([track]);
        if (track.kind === 'video') {
          upsertVideoTile(peerSocketId, entry.name, stream, false);
          track.onended = () => removeVideoTile(peerSocketId);
        } else if (track.kind === 'audio') {
          let audioEl = document.getElementById(`audio-${peerSocketId}`) as HTMLAudioElement | null;
          if (!audioEl && audioContainerRef.current) {
            audioEl = document.createElement('audio');
            audioEl.id = `audio-${peerSocketId}`;
            audioEl.autoplay = true;
            audioContainerRef.current.appendChild(audioEl);
          }
          if (audioEl) audioEl.srcObject = stream;
        }
      };

      return entry;
    },
    [attachLocalTracksToPC, upsertVideoTile, removeVideoTile]
  );

  const syncWebRTCPeers = useCallback(
    (list: RoomParticipant[]) => {
      const mySid = socketRef.current?.id;
      const activeIds = new Set<string>();
      for (const p of list) {
        if (p.socketId === mySid) continue;
        activeIds.add(p.socketId);
        if (!peersRef.current.has(p.socketId)) {
          createPeerConnection(p.socketId, p.name);
        }
      }
      for (const sid of Array.from(peersRef.current.keys())) {
        if (!activeIds.has(sid)) closePeer(sid);
      }
    },
    [createPeerConnection, closePeer]
  );

  const updatePeerTracks = useCallback(() => {
    for (const entry of peersRef.current.values()) {
      attachLocalTracksToPC(entry.pc);
    }
  }, [attachLocalTracksToPC]);

  const stopRecordingIfActive = useCallback(() => {
    if (recordIntervalRef.current) {
      window.clearInterval(recordIntervalRef.current);
      recordIntervalRef.current = null;
    }
    setRecording(false);
    setRecordSeconds(0);
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      mediaRecorderRef.current.stop();
    }
  }, []);

  const cleanupAllMedia = useCallback(() => {
    stopRecordingIfActive();
    if (localAudioStreamRef.current) {
      localAudioStreamRef.current.getTracks().forEach((t) => t.stop());
      localAudioStreamRef.current = null;
    }
    if (localVideoStreamRef.current) {
      localVideoStreamRef.current.getTracks().forEach((t) => t.stop());
      localVideoStreamRef.current = null;
    }
    micOnRef.current = false;
    camOnRef.current = false;
    setMicOn(false);
    setCamOn(false);
    for (const sid of Array.from(peersRef.current.keys())) {
      closePeer(sid);
    }
    setVideoStreams([]);
  }, [stopRecordingIfActive, closePeer]);

  const toggleMic = useCallback(
    async (forceState?: boolean) => {
      const next = typeof forceState === 'boolean' ? forceState : !micOnRef.current;
      try {
        if (next) {
          if (!localAudioStreamRef.current) {
            localAudioStreamRef.current = await navigator.mediaDevices.getUserMedia({ audio: true });
          }
          localAudioStreamRef.current.getAudioTracks().forEach((t) => (t.enabled = true));
          micOnRef.current = true;
          setMicOn(true);
        } else {
          if (localAudioStreamRef.current) {
            localAudioStreamRef.current.getAudioTracks().forEach((t) => (t.enabled = false));
          }
          micOnRef.current = false;
          setMicOn(false);
        }
        updatePeerTracks();
        socketRef.current?.emit('media:status', {
          micOn: micOnRef.current,
          camOn: camOnRef.current,
        });
      } catch {
        notify('دسترسی به میکروفون داده نشد.', 'error');
      }
    },
    [notify, updatePeerTracks]
  );

  // Connect Socket.IO
  useEffect(() => {
    const token = getAuthToken();
    const socket = io({
      auth: token ? { token } : undefined,
      withCredentials: true,
    });
    socketRef.current = socket;

    socket.on('connect', () => {
      setConnected(true);
      socket.emit('room:join', { code });
    });

    socket.on('disconnect', () => {
      setConnected(false);
    });

    socket.on('room:kicked', ({ reason }: { reason: string }) => {
      notify(reason, 'error');
      cleanupAllMedia();
      onExit();
    });

    socket.on(
      'room:state',
      (payload: {
        cls: {
          code: string;
          title: string;
          chatLockedAll: boolean;
          mutedChatUserIds: string[];
          files: ClassFileRecord[];
        };
        isHost: boolean;
        stage: StageState;
        wbBackgrounds: Record<string, WbBgType>;
        strokes: Record<string, WbStroke[]>;
        chat: ChatMessage[];
        poll: PollState | null;
      }) => {
        setRoomTitle(payload.cls.title);
        setIsHost(payload.isHost);
        setStage(payload.stage);
        setWbBackgrounds(payload.wbBackgrounds || { 'wb-1': 'plain' });
        setStrokesMap(payload.strokes || {});
        setFiles(payload.cls.files || []);
        setChatLockedAll(payload.cls.chatLockedAll);
        setMutedChatUserIds(payload.cls.mutedChatUserIds || []);
        setChatMessages(payload.chat || []);
        setPoll(payload.poll || null);
      }
    );

    socket.on(
      'room:participants',
      (data: {
        participants: RoomParticipant[];
        chatLockedAll: boolean;
        mutedChatUserIds: string[];
      }) => {
        setParticipants(data.participants);
        setChatLockedAll(data.chatLockedAll);
        setMutedChatUserIds(data.mutedChatUserIds);
        const me = data.participants.find((p) => p.userId === user.id);
        if (me) setHandRaised(me.handRaised);
        syncWebRTCPeers(data.participants);
      }
    );

    socket.on('room:force-mute-mic', () => {
      notify('معلم دسترسی میکروفون شما را بست.', 'error');
      if (micOnRef.current) toggleMic(false);
    });

    socket.on('room:chat', (msg: ChatMessage) => {
      setChatMessages((prev) => {
        if (prev.some((m) => m.id === msg.id)) return prev;
        return [...prev, msg];
      });
    });

    socket.on('room:reaction', (burst: ReactionBurst) => {
      setReactions((prev) => [...prev.slice(-4), burst]);
      window.setTimeout(() => {
        setReactions((prev) => prev.filter((item) => item.id !== burst.id));
      }, 2600);
    });

    socket.on('room:file-added', ({ file, stage: newStage }: { file: ClassFileRecord; stage: StageState }) => {
      setFiles((prev) => (prev.some((f) => f.id === file.id) ? prev : [...prev, file]));
      setStage(newStage);
      notify(`فایل جدید اضافه شد: ${file.name}`, 'info');
    });

    socket.on('room:stage-change', (newStage: StageState) => {
      setStage(newStage);
    });

    socket.on('wb:stroke', ({ contextKey, stroke }: { contextKey: string; stroke: WbStroke }) => {
      setStrokesMap((prev) => {
        const curr = prev[contextKey] || [];
        if (curr.some((s) => s.id === stroke.id)) return prev;
        return { ...prev, [contextKey]: [...curr, stroke] };
      });
    });

    socket.on('wb:sync-context', ({ contextKey, strokes }: { contextKey: string; strokes: WbStroke[] }) => {
      setStrokesMap((prev) => ({ ...prev, [contextKey]: strokes }));
    });

    socket.on('wb:bg', ({ contextKey, bgType }: { contextKey: string; bgType: WbBgType }) => {
      setWbBackgrounds((prev) => ({ ...prev, [contextKey]: bgType }));
    });

    socket.on('poll:update', (nextPoll: PollState | null) => {
      setPoll(nextPoll);
    });

    socket.on(
      'webrtc:signal',
      async ({
        fromSocketId,
        name,
        data,
      }: {
        fromSocketId: string;
        name: string;
        data: { description?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit };
      }) => {
        let entry = peersRef.current.get(fromSocketId);
        if (!entry) entry = createPeerConnection(fromSocketId, name);
        const { pc } = entry;
        try {
          if (data.description) {
            const offerCollision =
              data.description.type === 'offer' &&
              (entry.makingOffer || pc.signalingState !== 'stable');
            entry.ignoreOffer = !entry.polite && offerCollision;
            if (entry.ignoreOffer) return;

            await pc.setRemoteDescription(data.description);
            if (data.description.type === 'offer') {
              await pc.setLocalDescription();
              socket.emit('webrtc:signal', {
                targetSocketId: fromSocketId,
                data: { description: pc.localDescription },
              });
            }
          } else if (data.candidate) {
            try {
              await pc.addIceCandidate(data.candidate);
            } catch (err) {
              if (!entry.ignoreOffer) throw err;
            }
          }
        } catch (err) {
          console.error('WebRTC Signal Error:', err);
        }
      }
    );

    socket.on('webrtc:peer-left', ({ socketId }: { socketId: string }) => {
      closePeer(socketId);
    });

    return () => {
      cleanupAllMedia();
      socket.emit('room:leave');
      socket.disconnect();
      socketRef.current = null;
    };
  }, [code, user.id, notify, onExit, cleanupAllMedia, syncWebRTCPeers, toggleMic, createPeerConnection, closePeer]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chatMessages]);

  async function toggleCamera() {
    if (!isHost) return;
    const next = !camOnRef.current;
    try {
      if (next) {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true });
        localVideoStreamRef.current = stream;
        camOnRef.current = true;
        setCamOn(true);
        upsertVideoTile('local', `${user.name} (شما)`, stream, true);
      } else {
        if (localVideoStreamRef.current) {
          localVideoStreamRef.current.getTracks().forEach((t) => t.stop());
          localVideoStreamRef.current = null;
        }
        camOnRef.current = false;
        setCamOn(false);
        removeVideoTile('local');
      }
      updatePeerTracks();
      socketRef.current?.emit('media:status', { micOn: micOnRef.current, camOn: camOnRef.current });
    } catch {
      notify('دسترسی به دوربین داده نشد.', 'error');
    }
  }

  async function toggleRecording() {
    if (recording) {
      stopRecordingIfActive();
      return;
    }
    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: 30 },
        audio: true,
      });

      const audioCtx = new AudioContext();
      const dest = audioCtx.createMediaStreamDestination();
      if (displayStream.getAudioTracks().length) {
        audioCtx.createMediaStreamSource(displayStream).connect(dest);
      }
      try {
        const micStream =
          localAudioStreamRef.current || (await navigator.mediaDevices.getUserMedia({ audio: true }));
        audioCtx.createMediaStreamSource(micStream).connect(dest);
      } catch {
        // Record screen even if mic is unavailable
      }

      const combinedStream = new MediaStream([
        ...displayStream.getVideoTracks(),
        ...dest.stream.getAudioTracks(),
      ]);

      recordedChunksRef.current = [];
      const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')
        ? 'video/webm;codecs=vp9,opus'
        : 'video/webm';

      const recorder = new MediaRecorder(combinedStream, { mimeType });
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) recordedChunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(recordedChunksRef.current, { type: 'video/webm' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `class-${code}-${Date.now()}.webm`;
        a.click();
        URL.revokeObjectURL(url);
        displayStream.getTracks().forEach((t) => t.stop());
        notify('ویدیوی کلاس با موفقیت ذخیره شد.', 'success');
      };

      displayStream.getVideoTracks()[0].onended = () => stopRecordingIfActive();
      recorder.start(1000);
      setRecording(true);
      setRecordSeconds(0);
      recordIntervalRef.current = window.setInterval(() => {
        setRecordSeconds((s) => s + 1);
      }, 1000);
    } catch {
      notify('ضبط کلاس لغو شد.', 'info');
    }
  }

  async function handleFileUpload(e: FormEvent) {
    e.preventDefault();
    const file = fileInputRef.current?.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file);
    setUploadStatus('در حال آپلود و پردازش فایل...');
    try {
      await apiFetch(`/api/classes/${code}/upload`, {
        method: 'POST',
        body: fd,
      });
      setUploadStatus('');
      if (fileInputRef.current) fileInputRef.current.value = '';
      setFilesModalOpen(false);
    } catch (err) {
      setUploadStatus('');
      notify(err instanceof Error ? err.message : 'خطا در آپلود فایل', 'error');
    }
  }

  function sendChatMessage(e: FormEvent) {
    e.preventDefault();
    const txt = chatInput.trim();
    if (!txt) return;
    socketRef.current?.emit('room:chat', { text: txt });
    setChatInput('');
  }

  function toggleFullscreen() {
    if (!document.fullscreenElement) {
      layoutRef.current?.requestFullscreen?.().catch(() => {});
      setIsFullscreen(true);
    } else {
      document.exitFullscreen?.().catch(() => {});
      setIsFullscreen(false);
    }
  }

  function createPollSubmit(e: FormEvent) {
    e.preventDefault();
    const cleanOpts = pollOptions.map((o) => o.trim()).filter(Boolean);
    if (!pollQuestion.trim() || cleanOpts.length < 2) {
      notify('سوال و حداقل ۲ گزینه وارد کنید.', 'error');
      return;
    }
    socketRef.current?.emit('poll:create', { question: pollQuestion, options: cleanOpts });
    setPollModalOpen(false);
    setPollQuestion('');
  }

  const meParticipant = participants.find((p) => p.userId === user.id);
  const studentMicAllowed = Boolean(meParticipant?.micAllowed);
  const chatBlocked = !isHost && (chatLockedAll || mutedChatUserIds.includes(user.id));

  const sortedParticipants = [...participants].sort((a, b) => {
    if (a.role === 'teacher' && b.role !== 'teacher') return -1;
    if (b.role === 'teacher' && a.role !== 'teacher') return 1;
    if (a.handRaised !== b.handRaised) return a.handRaised ? -1 : 1;
    return 0;
  });

  const recMin = String(Math.floor(recordSeconds / 60)).padStart(2, '0');
  const recSec = String(recordSeconds % 60).padStart(2, '0');
  const totalPollVotes = poll ? poll.options.reduce((sum, o) => sum + o.votes, 0) : 0;
  const userAlreadyVoted = poll ? poll.votedUserIds.includes(user.id) : false;

  return (
    <div ref={layoutRef} className="h-screen flex flex-col overflow-hidden bg-[#0b1120] text-slate-100">
      {/* Top Classroom Bar */}
      <header className="h-14 shrink-0 bg-slate-900 border-b border-slate-800 px-4 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <span
            className={`w-2.5 h-2.5 rounded-full shrink-0 ${
              connected ? 'bg-emerald-500 shadow-[0_0_8px_#10b981]' : 'bg-amber-500'
            }`}
            title={connected ? 'متصل به سرور زنده' : 'در حال اتصال...'}
          />
          <h1 className="font-bold text-sm md:text-base text-white truncate">{roomTitle}</h1>
          <span className="text-slate-600 hidden sm:inline" aria-hidden="true">
            ·
          </span>
          <button
            type="button"
            onClick={() => {
              navigator.clipboard.writeText(code);
              notify('کد ۷ رقمی کپی شد.', 'success');
            }}
            className="hidden sm:inline-flex items-center gap-1.5 text-xs text-slate-300 hover:text-white font-mono-num whitespace-nowrap shrink-0"
            title="کپی کد کلاس"
          >
            <span>کد: {code}</span>
            <Copy className="w-3 h-3 text-slate-400" />
          </button>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {recording && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-600 text-white font-mono-num text-xs font-bold">
              <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
              REC {recMin}:{recSec}
            </span>
          )}

          {isHost && (
            <button
              type="button"
              onClick={toggleRecording}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap ${
                recording
                  ? 'bg-rose-600 hover:bg-rose-500 text-white'
                  : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700'
              }`}
            >
              {recording ? <Square className="w-3.5 h-3.5" /> : <Disc className="w-3.5 h-3.5 text-rose-400" />}
              <span className="hidden md:inline">{recording ? 'توقف و ذخیره' : 'ضبط کلاس'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={toggleFullscreen}
            className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300"
            title={isFullscreen ? 'خروج از تمام‌صفحه' : 'تمام‌صفحه'}
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={() => setSidebarOpen((o) => !o)}
            className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300"
            title={sidebarOpen ? 'بستن سایدبار' : 'نمایش سایدبار'}
          >
            {sidebarOpen ? <PanelRightClose className="w-4 h-4" /> : <PanelRightOpen className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={() => {
              cleanupAllMedia();
              onExit();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>خروج</span>
          </button>
        </div>
      </header>

      {/* Main Classroom Body */}
      <div className="flex-1 flex flex-col lg:flex-row min-h-0">
        {/* Right Sidebar: Participants & Chat */}
        {sidebarOpen && (
          <aside className="w-full lg:w-80 shrink-0 bg-slate-900 border-b lg:border-b-0 lg:border-l border-slate-800 flex flex-row lg:flex-col h-64 lg:h-auto min-h-0">
            {/* Participants List */}
            <div className="w-1/2 lg:w-full lg:h-[44%] border-l lg:border-l-0 lg:border-b border-slate-800 flex flex-col min-h-0">
              <div className="px-3 py-2.5 bg-slate-950/60 border-b border-slate-800 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-200">
                  <Users className="w-3.5 h-3.5 text-teal-400" />
                  <span>اعضای کلاس</span>
                  <span className="text-slate-400 font-mono-num">({participants.length})</span>
                </div>
                {isHost && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => socketRef.current?.emit('room:clear-hands')}
                      className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] text-slate-300"
                      title="پایین آوردن همه دست‌ها"
                    >
                      پایین‌دست
                    </button>
                    <button
                      type="button"
                      onClick={() => socketRef.current?.emit('room:mute-all-mics')}
                      className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] text-rose-300"
                      title="بستن میکروفون همه دانش‌آموزان"
                    >
                      سکوت‌کل
                    </button>
                  </div>
                )}
              </div>

              <div className="flex-1 overflow-y-auto p-2 flex flex-col gap-1.5">
                {sortedParticipants.map((p) => (
                  <div
                    key={p.socketId}
                    className={`rounded-xl p-2.5 border transition-colors ${
                      p.handRaised
                        ? 'bg-amber-500/10 border-amber-500/40'
                        : 'bg-slate-950/70 border-slate-800/80'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {p.handRaised && <Hand className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
                        <span className="font-semibold text-slate-100 truncate">{p.name}</span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0 text-[11px] text-slate-400">
                        {p.micOn ? (
                          <Mic className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <MicOff className="w-3.5 h-3.5 text-slate-600" />
                        )}
                        {p.camOn && <Video className="w-3.5 h-3.5 text-sky-400" />}
                        <span>{p.role === 'teacher' ? 'استاد' : 'فراگیر'}</span>
                      </div>
                    </div>

                    {isHost && p.role !== 'teacher' && (
                      <div className="flex items-center gap-1.5 mt-2 flex-wrap">
                        <button
                          type="button"
                          onClick={() =>
                            socketRef.current?.emit('room:toggle-mic-permission', {
                              targetUserId: p.userId,
                              allowed: !p.micAllowed,
                            })
                          }
                          className={`px-2 py-1 rounded-lg text-[11px] font-medium transition-colors ${
                            p.micAllowed
                              ? 'bg-emerald-600/25 text-emerald-300 border border-emerald-500/40'
                              : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                          }`}
                        >
                          {p.micAllowed ? 'قطع میکروفون' : 'اجازه صدا'}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            socketRef.current?.emit('room:toggle-chat-user', {
                              targetUserId: p.userId,
                              muted: !p.chatMuted,
                            })
                          }
                          className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] text-slate-300"
                        >
                          {p.chatMuted ? 'باز کردن چت' : 'بستن چت'}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const ok = await askConfirm(
                              'بن کردن دانش‌آموز',
                              `آیا ${p.name} از این کلاس اخراج و بن شود؟`,
                              true
                            );
                            if (ok) {
                              socketRef.current?.emit('room:ban-user', { targetUserId: p.userId });
                            }
                          }}
                          className="p-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-400"
                          title="بن از کلاس"
                        >
                          <Ban className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Public Chat Panel */}
            <div className="w-1/2 lg:w-full lg:h-[56%] flex flex-col min-h-0">
              <div className="px-3 py-2.5 bg-slate-950/60 border-b border-slate-800 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-200">
                  <MessageSquare className="w-3.5 h-3.5 text-sky-400" />
                  <span>گفتگوی کلاس</span>
                </div>
                {isHost && (
                  <button
                    type="button"
                    onClick={() =>
                      socketRef.current?.emit('room:toggle-chat-all', { locked: !chatLockedAll })
                    }
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-medium ${
                      chatLockedAll
                        ? 'bg-rose-500/20 text-rose-300'
                        : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                    }`}
                  >
                    {chatLockedAll ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                    <span>{chatLockedAll ? 'چت بسته' : 'چت باز'}</span>
                  </button>
                )}
              </div>

              <div className="flex-1 overflow-y-auto p-2.5 flex flex-col gap-2">
                {chatMessages.length === 0 && (
                  <p className="text-center text-xs text-slate-500 my-auto">
                    هنوز پیامی ارسال نشده است.
                  </p>
                )}
                {chatMessages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`rounded-xl px-3 py-2 text-xs border ${
                      msg.role === 'teacher'
                        ? 'bg-teal-950/40 border-teal-800/50'
                        : 'bg-slate-950/80 border-slate-800/80'
                    }`}
                  >
                    <div className="flex items-center justify-between text-[10px] text-slate-400 mb-1">
                      <span className={msg.role === 'teacher' ? 'text-teal-300 font-bold' : 'text-slate-300 font-semibold'}>
                        {msg.name}
                      </span>
                      <span className="font-mono-num">{msg.time}</span>
                    </div>
                    <div className="text-slate-100 leading-relaxed break-words">{msg.text}</div>
                  </div>
                ))}
                <div ref={chatEndRef} />
              </div>

              {/* Quick Emoji Reactions */}
              <div className="px-2.5 py-1.5 border-t border-slate-800/80 flex items-center justify-between bg-slate-950/40">
                <span className="text-[10px] text-slate-500">واکنش سریع:</span>
                <div className="flex items-center gap-1">
                  {QUICK_REACTIONS.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      onClick={() => socketRef.current?.emit('room:reaction', { emoji })}
                      className="w-7 h-7 rounded-lg hover:bg-slate-800 flex items-center justify-center text-sm transition-transform active:scale-125"
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              </div>

              <form onSubmit={sendChatMessage} className="p-2 border-t border-slate-800 flex items-center gap-1.5">
                <input
                  type="text"
                  disabled={chatBlocked}
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder={chatBlocked ? 'چت توسط معلم بسته شده است' : 'پیام خود را بنویسید...'}
                  className="flex-1 px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-teal-500 disabled:opacity-50"
                />
                <button
                  type="submit"
                  disabled={chatBlocked}
                  className="p-2 rounded-xl bg-teal-600 hover:bg-teal-500 disabled:opacity-40 text-white"
                  title="ارسال پیام"
                >
                  <Send className="w-4 h-4" />
                </button>
              </form>
            </div>
          </aside>
        )}

        {/* Center Stage Area */}
        <main className="flex-1 flex flex-col min-w-0 min-h-0 p-2.5 gap-2.5 relative">
          {/* WebRTC Video Dock + Audio Container */}
          {videoStreams.length > 0 && (
            <div className="flex items-center gap-2.5 overflow-x-auto shrink-0 pb-1">
              {videoStreams.map((vs) => (
                <VideoTile key={vs.id} label={vs.label} stream={vs.stream} muted={vs.muted} />
              ))}
            </div>
          )}
          <div ref={audioContainerRef} className="hidden" />

          {/* Live Poll Floating Banner */}
          {poll && (
            <div className="bg-slate-900/95 border border-teal-500/40 rounded-2xl p-3.5 shadow-xl shrink-0">
              <div className="flex items-start justify-between gap-3 mb-2.5">
                <div>
                  <div className="text-[11px] font-semibold text-teal-400 mb-0.5">
                    {poll.active ? 'نظرسنجی زنده' : 'نتیجه نظرسنجی (پایان‌یافته)'} ·{' '}
                    <span className="font-mono-num">{totalPollVotes} رای</span>
                  </div>
                  <h4 className="text-sm font-bold text-white">{poll.question}</h4>
                </div>
                {isHost && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    {poll.active && (
                      <button
                        type="button"
                        onClick={() => socketRef.current?.emit('poll:close')}
                        className="px-2.5 py-1 rounded-lg bg-amber-600/20 hover:bg-amber-600/30 text-amber-300 text-xs"
                      >
                        بستن رای‌گیری
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => socketRef.current?.emit('poll:clear')}
                      className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300"
                      title="بستن پنل"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                {poll.options.map((opt) => {
                  const pct = totalPollVotes > 0 ? Math.round((opt.votes / totalPollVotes) * 100) : 0;
                  const canVote = !isHost && poll.active && !userAlreadyVoted;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={!canVote}
                      onClick={() =>
                        socketRef.current?.emit('poll:vote', { pollId: poll.id, optionId: opt.id })
                      }
                      className={`relative overflow-hidden rounded-xl border p-2.5 text-right transition-colors ${
                        canVote
                          ? 'bg-slate-950 border-slate-700 hover:border-teal-500 cursor-pointer'
                          : 'bg-slate-950/70 border-slate-800 cursor-default'
                      }`}
                    >
                      <div
                        className="absolute inset-y-0 right-0 bg-teal-600/20 transition-all duration-300"
                        style={{ width: `${pct}%` }}
                      />
                      <div className="relative flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-slate-100 truncate">{opt.label}</span>
                        <span className="font-mono-num text-teal-300 shrink-0">
                          {pct}% ({opt.votes})
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Whiteboard & File Stage */}
          <WhiteboardStage
            socket={socketRef.current}
            isHost={isHost}
            stage={stage}
            wbBackgrounds={wbBackgrounds}
            strokesMap={strokesMap}
            files={files}
            reactions={reactions}
            onSwitchToWhiteboard={() =>
              socketRef.current?.emit('room:stage-change', { mode: 'whiteboard' })
            }
            onOpenFilesModal={() => setFilesModalOpen(true)}
            askConfirm={askConfirm}
            notify={notify}
            onLocalStrokesUpdate={updateLocalStrokes}
          />

          {/* Bottom Controls Dock */}
          <div className="shrink-0 flex items-center justify-center gap-3 flex-wrap pt-1">
            {isHost ? (
              <>
                <DockButton
                  active={stage.mode === 'whiteboard'}
                  onClick={() => socketRef.current?.emit('room:stage-change', { mode: 'whiteboard' })}
                  icon={<PenTool className="w-5 h-5" />}
                  label="تخته سفید"
                />
                <DockButton
                  active={stage.mode === 'file'}
                  onClick={() => setFilesModalOpen(true)}
                  icon={<FolderUp className="w-5 h-5" />}
                  label="آپلود فایل"
                />
                <DockButton
                  activeGreen={micOn}
                  onClick={() => toggleMic()}
                  icon={micOn ? <Mic className="w-5 h-5" /> : <MicOff className="w-5 h-5" />}
                  label={micOn ? 'قطع صدا' : 'میکروفون'}
                />
                <DockButton
                  activeGreen={camOn}
                  onClick={toggleCamera}
                  icon={camOn ? <Video className="w-5 h-5" /> : <VideoOff className="w-5 h-5" />}
                  label={camOn ? 'قطع دوربین' : 'دوربین'}
                />
                <DockButton
                  active={Boolean(poll?.active)}
                  onClick={() => setPollModalOpen(true)}
                  icon={<BarChart3 className="w-5 h-5" />}
                  label="نظرسنجی"
                />
              </>
            ) : (
              <>
                <DockButton
                  active={handRaised}
                  onClick={() => {
                    const next = !handRaised;
                    setHandRaised(next);
                    socketRef.current?.emit('room:raise-hand', { raised: next });
                  }}
                  icon={<Hand className="w-5 h-5" />}
                  label={handRaised ? 'پایین آوردن دست' : 'بالا بردن دست'}
                />
                <DockButton
                  disabled={!studentMicAllowed}
                  activeGreen={micOn}
                  onClick={() => toggleMic()}
                  icon={
                    !studentMicAllowed ? (
                      <Lock className="w-5 h-5" />
                    ) : micOn ? (
                      <Mic className="w-5 h-5" />
                    ) : (
                      <MicOff className="w-5 h-5" />
                    )
                  }
                  label={
                    !studentMicAllowed
                      ? 'میکروفون (قفل)'
                      : micOn
                      ? 'قطع میکروفون'
                      : 'باز کردن میکروفون'
                  }
                />
              </>
            )}
          </div>
        </main>
      </div>

      {/* Files Upload & Library Modal */}
      {filesModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-xl bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-lg font-bold text-white">آپلود و مدیریت فایل‌های کلاس</h3>
              <button
                type="button"
                onClick={() => setFilesModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-400 mb-4">
              فرمت‌های مجاز: PDF, DOCX, DOC, TXT, PNG, JPG, PPTX (قابلیت نوشتن و حاشیه‌نویسی روی همه فایل‌ها فعال است)
            </p>

            <form onSubmit={handleFileUpload} className="flex flex-col sm:flex-row gap-2.5 mb-3">
              <input
                ref={fileInputRef}
                type="file"
                required
                accept=".pdf,.doc,.docx,.txt,.png,.jpg,.jpeg,.webp,.gif,.ppt,.pptx"
                className="flex-1 text-xs text-slate-300 file:ml-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:bg-slate-800 file:text-slate-200 hover:file:bg-slate-700 bg-slate-950 border border-slate-800 rounded-xl p-1.5"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold whitespace-nowrap"
              >
                آپلود و نمایش روی تخته
              </button>
            </form>
            {uploadStatus && <p className="text-xs text-teal-400 mb-3">{uploadStatus}</p>}

            <h4 className="text-xs font-bold text-slate-300 mb-2 mt-4">فایل‌های بارگذاری‌شده:</h4>
            <div className="max-h-56 overflow-y-auto flex flex-col gap-2">
              {files.length === 0 ? (
                <p className="text-xs text-slate-500 py-4 text-center">هنوز فایلی آپلود نشده است.</p>
              ) : (
                files.map((f) => (
                  <div
                    key={f.id}
                    className="flex items-center justify-between gap-2 bg-slate-950 border border-slate-800 rounded-xl px-3 py-2.5 text-xs"
                  >
                    <span className="truncate text-slate-200">{f.name}</span>
                    <button
                      type="button"
                      onClick={() => {
                        socketRef.current?.emit('room:stage-change', {
                          mode: 'file',
                          fileId: f.id,
                          filePage: 1,
                        });
                        setFilesModalOpen(false);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-white font-medium whitespace-nowrap"
                    >
                      نمایش روی تخته
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Quick Poll Creator Modal */}
      {pollModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-lg font-bold text-white">ایجاد نظرسنجی / آزمون سریع</h3>
              <button
                type="button"
                onClick={() => setPollModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={createPollSubmit} className="flex flex-col gap-3">
              <div>
                <label className="block text-xs text-slate-300 mb-1">صورت سوال</label>
                <input
                  type="text"
                  required
                  value={pollQuestion}
                  onChange={(e) => setPollQuestion(e.target.value)}
                  placeholder="مثلاً: آیا مبحث را کاملاً متوجه شدید؟"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-white focus:outline-none focus:border-teal-500"
                />
              </div>

              <div className="flex items-center gap-2 text-xs">
                <span className="text-slate-400">قالب سریع:</span>
                <button
                  type="button"
                  onClick={() => setPollOptions(['بله', 'خیر'])}
                  className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                >
                  بله / خیر
                </button>
                <button
                  type="button"
                  onClick={() => setPollOptions(['گزینه ۱', 'گزینه ۲', 'گزینه ۳', 'گزینه ۴'])}
                  className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                >
                  ۴ گزینه‌ای
                </button>
              </div>

              <div className="flex flex-col gap-2">
                {pollOptions.map((opt, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      type="text"
                      required
                      value={opt}
                      onChange={(e) =>
                        setPollOptions((prev) => prev.map((v, i) => (i === idx ? e.target.value : v)))
                      }
                      placeholder={`گزینه ${idx + 1}`}
                      className="flex-1 px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-teal-500"
                    />
                    {pollOptions.length > 2 && (
                      <button
                        type="button"
                        onClick={() => setPollOptions((prev) => prev.filter((_, i) => i !== idx))}
                        className="p-2 rounded-lg bg-slate-800 text-rose-400"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
                {pollOptions.length < 5 && (
                  <button
                    type="button"
                    onClick={() => setPollOptions((prev) => [...prev, ''])}
                    className="inline-flex items-center gap-1 text-xs text-teal-400 hover:underline self-start"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>افزودن گزینه</span>
                  </button>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 mt-2">
                <button
                  type="button"
                  onClick={() => setPollModalOpen(false)}
                  className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 text-xs font-medium"
                >
                  انصراف
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>شروع نظرسنجی</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

function VideoTile({
  label,
  stream,
  muted,
}: {
  label: string;
  stream: MediaStream;
  muted: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.srcObject = stream;
    }
  }, [stream]);

  return (
    <div className="relative w-48 h-28 rounded-xl overflow-hidden bg-black border border-slate-700 shrink-0 shadow-lg">
      <video ref={videoRef} autoPlay playsInline muted={muted} className="w-full h-full object-cover" />
      <div className="absolute bottom-1.5 right-1.5 px-2 py-0.5 rounded bg-slate-950/75 text-[11px] text-slate-100">
        {label}
      </div>
    </div>
  );
}

function DockButton({
  icon,
  label,
  active,
  activeGreen,
  disabled,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  active?: boolean;
  activeGreen?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`min-w-[104px] px-4 py-2.5 rounded-2xl border flex flex-col items-center gap-1 text-xs font-semibold transition-all whitespace-nowrap ${
        disabled
          ? 'opacity-45 cursor-not-allowed bg-slate-900 border-slate-800 text-slate-400'
          : activeGreen
          ? 'bg-emerald-600 border-emerald-500 text-white shadow-lg'
          : active
          ? 'bg-teal-600 border-teal-500 text-white shadow-lg'
          : 'bg-slate-900 border-slate-800 text-slate-200 hover:bg-slate-800'
      }`}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}
