import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import WebSocket from 'ws';
import { canAccessMeetingTranscript, signSessionToken } from '../server/security.ts';
import { attachRealtimeServer } from '../server/realtime.ts';
import {
  RoomTranscriptMemoryStore,
  SttConfigurationError,
  extractGeminiRateLimitInfo,
  generateStructuredLectureNotes,
  transcribeAudioChunkInMemory,
} from '../server/transcription.ts';
import { encodePcm16ToWavBase64 } from './meetingTranscriber.ts';

describe('Real-time Meeting Transcription & AI Lecture Notes', () => {
  it('encodes 16kHz PCM WAV chunk in memory without saving any recording', () => {
    const samples = new Float32Array([0.1, -0.2, 0.35, -0.4, 0.25, -0.15]);
    const base64 = encodePcm16ToWavBase64(samples, 16_000);
    assert.ok(base64.length > 0);
    const decoded = Buffer.from(base64, 'base64');
    assert.equal(decoded.subarray(0, 4).toString('ascii'), 'RIFF');
    assert.equal(decoded.subarray(8, 12).toString('ascii'), 'WAVE');
  });

  it('transcribes chunk in memory and zeroes temporary audio buffer immediately on success and failure', async () => {
    const audioBuf = Buffer.from([12, 34, 56, 78, 90, 11]);
    const res = await transcribeAudioChunkInMemory(
      { buffer: audioBuf, mimeType: 'audio/wav', speakerName: 'Ruhani' },
      {
        env: { DEEPGRAM_API_KEY: 'dg-test-key' } as unknown as NodeJS.ProcessEnv,
        fetchFn: async () =>
          new Response(
            JSON.stringify({
              results: {
                channels: [{ alternatives: [{ transcript: 'Hello peer group!' }] }],
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          ),
      }
    );

    assert.equal(res.text, 'Hello peer group!');
    assert.equal(res.provider, 'deepgram');
    // Temporary audio buffer must be completely wiped after processing
    assert.equal(audioBuf.every((byte) => byte === 0), true);

    const errBuf = Buffer.from([99, 88, 77, 66]);
    await assert.rejects(
      () =>
        transcribeAudioChunkInMemory(
          { buffer: errBuf, mimeType: 'audio/wav' },
          { env: {} as unknown as NodeJS.ProcessEnv }
        ),
      SttConfigurationError
    );
    assert.equal(errBuf.every((byte) => byte === 0), true);
  });

  it('keeps only text segments in memory and clears room cleanly', () => {
    const store = new RoomTranscriptMemoryStore();
    store.setEnabled('room-1', true, 'host-1');
    store.addParticipant('room-1', 'peer-2');
    store.appendSegment('room-1', {
      id: 'seg-1',
      speakerId: 'peer-2',
      speakerName: 'Maya',
      text: 'Let us review binary search trees.',
      timestampMs: 12_000,
      timestampLabel: '00:12',
      createdAt: new Date().toISOString(),
    });

    const state = store.getRoomState('room-1');
    assert.ok(state);
    assert.equal(state.enabled, true);
    assert.equal(state.segments.length, 1);
    assert.equal('audioBuffer' in state, false);
    assert.equal('recordingUrl' in state, false);

    const formatted = store.formatTranscriptLines(state.segments);
    assert.equal(formatted, '[00:12] Maya: Let us review binary search trees.');

    store.clearRoom('room-1');
    assert.equal(store.getRoomState('room-1'), undefined);
  });

  it('generates structured lecture notes with all 8 required fields', async () => {
    const { notes, model } = await generateStructuredLectureNotes(
      {
        title: 'Distributed Systems Study Circle',
        topic: 'Consensus',
        hostName: 'Ruhani',
        fullTranscript: '[00:05] Ruhani: Today we cover Raft leader election and log replication.',
        segments: [],
      },
      {
        env: {
          ADAPTION_API_KEY: 'test-key',
          ADAPTION_API_BASE_URL: 'https://ai.example.test/v1',
          ADAPTION_MODEL_ID: 'test-notes-model',
        } as unknown as NodeJS.ProcessEnv,
        fetchFn: async () =>
          new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      meetingTitle: 'Distributed Systems Study Circle',
                      shortSummary: 'Reviewed Raft consensus fundamentals.',
                      mainTopics: ['Leader Election', 'Log Replication'],
                      keyPoints: ['Terms prevent split-brain leaders'],
                      importantTerms: [
                        { term: 'Term', definition: 'Logical clock incremented per election' },
                      ],
                      questionsDiscussed: ['How are stale leaders detected?'],
                      actionItems: ['Implement heartbeat timer'],
                      followUpTopics: ['Paxos comparison'],
                    }),
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          ),
      }
    );

    assert.equal(model, 'test-notes-model');
    assert.equal(notes.meetingTitle, 'Distributed Systems Study Circle');
    assert.equal(notes.shortSummary, 'Reviewed Raft consensus fundamentals.');
    assert.deepEqual(notes.mainTopics, ['Leader Election', 'Log Replication']);
    assert.deepEqual(notes.keyPoints, ['Terms prevent split-brain leaders']);
    assert.equal(notes.importantTerms[0]?.term, 'Term');
    assert.deepEqual(notes.questionsDiscussed, ['How are stale leaders detected?']);
    assert.deepEqual(notes.actionItems, ['Implement heartbeat timer']);
    assert.deepEqual(notes.followUpTopics, ['Paxos comparison']);
  });

  it('restricts transcript and summary access to host, participants, group members, and admin', () => {
    assert.equal(
      canAccessMeetingTranscript({
        actorUserId: 'host-1',
        actorRole: 'peer',
        hostUserId: 'host-1',
        participantIds: ['peer-2'],
      }),
      true
    );
    assert.equal(
      canAccessMeetingTranscript({
        actorUserId: 'peer-2',
        actorRole: 'peer',
        hostUserId: 'host-1',
        participantIds: ['peer-2'],
      }),
      true
    );
    assert.equal(
      canAccessMeetingTranscript({
        actorUserId: 'group-member-3',
        actorRole: 'peer',
        hostUserId: 'host-1',
        participantIds: [],
        isGroupMember: true,
      }),
      true
    );
    assert.equal(
      canAccessMeetingTranscript({
        actorUserId: 'outsider-99',
        actorRole: 'peer',
        hostUserId: 'host-1',
        participantIds: ['peer-2'],
        isGroupMember: false,
      }),
      false
    );
  });

  describe('WebSocket Audio Chunk Streaming & Host Disable', () => {
    let server: http.Server;
    let wsUrl = '';
    const observedBuffers: Buffer[] = [];

    before(async () => {
      server = http.createServer((_req, res) => {
        res.statusCode = 200;
        res.end('ok');
      });
      attachRealtimeServer(server, {
        isRoomHost: async (_roomId, userId) => userId === 'host-1',
        transcribeAudioChunk: async ({ buffer, speakerName }) => {
          observedBuffers.push(buffer);
          const text = `Transcribed from ${speakerName} (${buffer.length} bytes)`;
          buffer.fill(0);
          return { text, provider: 'deepgram' };
        },
      });
      await new Promise<void>((resolve) => {
        server.listen(0, '127.0.0.1', () => {
          const addr = server.address();
          if (addr && typeof addr === 'object') {
            wsUrl = `ws://127.0.0.1:${addr.port}/ws`;
          }
          resolve();
        });
      });
    });

    after(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    it('streams chunks over WS, wipes buffer, broadcasts transcript, and stops immediately when disabled', async () => {
      const hostToken = signSessionToken({
        sub: 'host-1',
        email: 'host@peergroup.community',
        role: 'peer',
      });
      const guestToken = signSessionToken({
        sub: 'guest-1',
        email: 'guest@peergroup.community',
        role: 'peer',
      });

      const hostWs = new WebSocket(wsUrl);
      const guestWs = new WebSocket(wsUrl);
      await Promise.all([
        new Promise<void>((r) => hostWs.once('open', () => r())),
        new Promise<void>((r) => guestWs.once('open', () => r())),
      ]);

      const guestEvents: Array<Record<string, unknown>> = [];
      guestWs.on('message', (raw) => {
        guestEvents.push(JSON.parse(raw.toString()) as Record<string, unknown>);
      });

      hostWs.send(JSON.stringify({ type: 'auth:identify', token: hostToken, userName: 'Host' }));
      guestWs.send(JSON.stringify({ type: 'auth:identify', token: guestToken, userName: 'Guest' }));
      hostWs.send(JSON.stringify({ type: 'room:join', roomId: 'ws-room-tx', token: hostToken, userName: 'Host' }));
      guestWs.send(JSON.stringify({ type: 'room:join', roomId: 'ws-room-tx', token: guestToken, userName: 'Guest' }));

      await new Promise((r) => setTimeout(r, 80));

      // Non-host cannot enable transcription
      guestWs.send(JSON.stringify({ type: 'transcript:control', roomId: 'ws-room-tx', action: 'start' }));
      await new Promise((r) => setTimeout(r, 40));

      // Host enables transcription and streams one audio chunk
      hostWs.send(JSON.stringify({ type: 'transcript:control', roomId: 'ws-room-tx', action: 'start' }));
      await new Promise((r) => setTimeout(r, 40));

      const sampleChunk = Buffer.from('RIFF_DUMMY_WAV_AUDIO_BYTES').toString('base64');
      hostWs.send(
        JSON.stringify({
          type: 'transcript:audio-chunk',
          roomId: 'ws-room-tx',
          audioBase64: sampleChunk,
          mimeType: 'audio/wav',
          speakerId: 'guest-1',
          speakerName: 'Guest',
          timestampMs: 5000,
          seq: 1,
        })
      );

      await new Promise((r) => setTimeout(r, 80));

      const segmentEvent = guestEvents.find((ev) => ev.type === 'transcript:segment');
      assert.ok(segmentEvent, 'Participant should receive live transcript segment');
      assert.equal(
        (segmentEvent.segment as { speakerName: string }).speakerName,
        'Guest'
      );
      assert.equal(observedBuffers.length, 1);
      assert.equal(observedBuffers[0].every((b) => b === 0), true);

      // Host disables transcription -> subsequent chunk is ignored immediately
      hostWs.send(JSON.stringify({ type: 'transcript:control', roomId: 'ws-room-tx', action: 'disable' }));
      await new Promise((r) => setTimeout(r, 40));
      hostWs.send(
        JSON.stringify({
          type: 'transcript:audio-chunk',
          roomId: 'ws-room-tx',
          audioBase64: sampleChunk,
          mimeType: 'audio/wav',
          speakerId: 'host-1',
          speakerName: 'Host',
          timestampMs: 8000,
          seq: 2,
        })
      );
      await new Promise((r) => setTimeout(r, 60));

      assert.equal(observedBuffers.length, 1);

      hostWs.close();
      guestWs.close();
    });
  });

  it('extracts friendly rate-limit cooldown from Gemini 429 errors and falls back when Adaption fails', async () => {
    const info = extractGeminiRateLimitInfo(
      new Error(
        '{"error":{"code":429,"status":"RESOURCE_EXHAUSTED","details":[{"retryDelay":"8.206s"}]}}'
      )
    );
    assert.equal(info.isRateLimit, true);
    assert.equal(info.retryAfterMs, 8206);
    assert.match(info.friendlyMessage, /pausing transcription for 9s/i);

    const { notes, model } = await generateStructuredLectureNotes(
      {
        title: 'Fallback Notes Test',
        hostName: 'Ruhani',
        fullTranscript: '[00:05] Ruhani: Discussed WebSockets and rate limits.',
        segments: [],
      },
      {
        env: {
          ADAPTION_API_KEY: 'bad-adaption',
          ADAPTION_API_BASE_URL: 'https://primary.invalid/v1',
          ADAPTION_FALLBACK_BASE_URL: 'https://fallback.invalid/v1',
          ADAPTION_MODEL_ID: 'primary-model',
          ADAPTION_FALLBACK_MODEL_ID: 'fallback-model',
          OPENAI_API_KEY: 'test-openai-key',
          OPENAI_NOTES_MODEL: 'gpt-4o-mini',
        } as unknown as NodeJS.ProcessEnv,
        fetchFn: async (input) => {
          const url = String(input);
          if (url.includes('invalid')) {
            return new Response('Tunnel down', { status: 502 });
          }
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      meetingTitle: 'Fallback Notes Test',
                      shortSummary: 'Fallback notes succeeded.',
                      mainTopics: ['WebSockets'],
                      keyPoints: ['Rate-limit cooldown works'],
                      importantTerms: [],
                      questionsDiscussed: [],
                      actionItems: [],
                      followUpTopics: [],
                    }),
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        },
      }
    );
    assert.equal(model, 'gpt-4o-mini');
    assert.equal(notes.shortSummary, 'Fallback notes succeeded.');

    // Also verify reasoning_content / array content extraction when message.content is empty
    const reasoningRes = await generateStructuredLectureNotes(
      {
        title: 'Reasoning Model Notes',
        hostName: 'Ruhani',
        fullTranscript: '[00:05] Ruhani: Discussed indexing.',
        segments: [],
      },
      {
        env: {
          ADAPTION_API_KEY: 'test-key',
          ADAPTION_API_BASE_URL: 'https://reasoning.test/v1',
          ADAPTION_MODEL_ID: 'glm-5.3-flash',
        } as unknown as NodeJS.ProcessEnv,
        fetchFn: async () =>
          new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: '',
                    reasoning_content:
                      'Thinking...\n{"meetingTitle":"Reasoning Model Notes","shortSummary":"Extracted from reasoning.","mainTopics":["Indexing"],"keyPoints":[],"importantTerms":[],"questionsDiscussed":[],"actionItems":[],"followUpTopics":[]}',
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          ),
      }
    );
    assert.equal(reasoningRes.notes.shortSummary, 'Extracted from reasoning.');
  });
});
