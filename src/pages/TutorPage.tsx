import React, { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Check,
  Copy,
  HelpCircle,
  Layers,
  Loader2,
  MessageSquarePlus,
  NotebookPen,
  Paperclip,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { motion } from 'motion/react';
import { apiFetch } from '../lib/api';
import { useToast } from '../contexts/ToastContext';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { RichAcademicContent } from '../components/RichAcademicContent';

interface ConversationItem {
  id: number;
  subjectId: number | null;
  title: string;
  explanationMode: string;
  updatedAt: string;
}

interface MessageItem {
  id: number;
  role: 'user' | 'assistant';
  content: string;
  attachmentName?: string | null;
  followUps?: string[];
}

interface SubjectOption {
  id: number;
  name: string;
}

interface SubjectTopicsResponse {
  units: Array<{
    id: number;
    unitNumber: string;
    title: string;
    topics: Array<{ id: number; title: string }>;
  }>;
}

const MODES = [
  { id: 'teach', label: 'Teach Naturally' },
  { id: 'simple', label: 'Simple Intuition' },
  { id: 'deep', label: 'Deep Academic' },
  { id: 'socratic', label: 'Socratic Hints' },
  { id: 'hint', label: 'Hint First' },
  { id: 'exam', label: 'Exam Answer' },
  { id: 'revision', label: 'Rapid Revision' },
  { id: 'viva', label: 'Viva Prep' },
  { id: 'compare', label: 'Compare Concepts' },
];

export function TutorPage() {
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const [activeConvId, setActiveConvId] = useState<number | null>(null);
  const [subjectId, setSubjectId] = useState<string>(searchParams.get('subjectId') || '');
  const [topicId, setTopicId] = useState<string>(searchParams.get('topicId') || '');
  const [mode, setMode] = useState('teach');
  const [input, setInput] = useState(searchParams.get('q') || '');
  const [attachment, setAttachment] = useState<File | null>(null);
  const [messages, setMessages] = useState<MessageItem[]>([]);
  const [loadingConv, setLoadingConv] = useState(false);
  const [sending, setSending] = useState(false);
  const [convertingKey, setConvertingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [pendingDeleteConv, setPendingDeleteConv] = useState<{ id: number; title: string } | null>(
    null
  );

  const { data: convsData } = useQuery({
    queryKey: ['tutor-conversations'],
    queryFn: () =>
      apiFetch<{ conversations: ConversationItem[] }>('/api/tutor/conversations'),
  });

  const { data: subjectsData } = useQuery({
    queryKey: ['subjects'],
    queryFn: () => apiFetch<{ subjects: SubjectOption[] }>('/api/subjects'),
  });

  const { data: subjectDetailData } = useQuery({
    queryKey: ['subject-detail-tutor', subjectId],
    enabled: Boolean(subjectId),
    queryFn: () => apiFetch<SubjectTopicsResponse>(`/api/subjects/${subjectId}`),
  });

  const subjectTopics = (subjectDetailData?.units || []).flatMap((u) => u.topics);

  const skipNextFetchRef = useRef(false);

  useEffect(() => {
    if (!activeConvId) return;
    if (skipNextFetchRef.current) {
      skipNextFetchRef.current = false;
      return;
    }
    let cancelled = false;
    setLoadingConv(true);
    setError(null);
    apiFetch<{ conversation: ConversationItem; messages: MessageItem[] }>(
      `/api/tutor/conversations/${activeConvId}`
    )
      .then((res) => {
        if (cancelled) return;
        const valid = Array.isArray(res?.messages)
          ? res.messages.filter((m): m is MessageItem => Boolean(m && m.role))
          : [];
        setMessages(valid);
        if (res?.conversation) {
          setMode(res.conversation.explanationMode || 'teach');
          setSubjectId(res.conversation.subjectId ? String(res.conversation.subjectId) : '');
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Unable to load conversation.');
      })
      .finally(() => {
        if (!cancelled) setLoadingConv(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeConvId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, sending]);

  const deleteConvMutation = useMutation({
    mutationFn: (convId: number) =>
      apiFetch(`/api/tutor/conversations/${convId}`, { method: 'DELETE' }),
    onSuccess: (_res, deletedId) => {
      if (activeConvId === deletedId) {
        setActiveConvId(null);
        setMessages([]);
      }
      setPendingDeleteConv(null);
      queryClient.invalidateQueries({ queryKey: ['tutor-conversations'] });
      showToast('Tutor session deleted', { variant: 'success' });
    },
    onError: (err) => {
      const msg = err instanceof Error ? err.message : 'Unable to delete session.';
      setError(msg);
      showToast(msg, { variant: 'error' });
    },
  });

  const sendMessage = async (overrideQuestion?: string) => {
    if (sending) return;
    const qText = (overrideQuestion ?? input).trim();
    if (!qText && !attachment) return;
    setSending(true);
    setError(null);
    try {
      const formData = new FormData();
      formData.append('question', qText);
      formData.append('explanationMode', mode);
      if (activeConvId) formData.append('conversationId', String(activeConvId));
      if (subjectId) formData.append('subjectId', subjectId);
      if (topicId) formData.append('topicId', topicId);
      if (attachment) formData.append('attachment', attachment);

      const res = await apiFetch<{
        conversationId: number;
        userMessage?: MessageItem;
        assistantMessage?: MessageItem;
      }>('/api/tutor/ask', {
        method: 'POST',
        body: formData,
      });

      const appended = [res?.userMessage, res?.assistantMessage].filter(
        (m): m is MessageItem => Boolean(m && m.role)
      );
      if (appended.length === 0) {
        throw new Error('Empty response received from tutor service.');
      }

      if (!activeConvId && res.conversationId) {
        skipNextFetchRef.current = true;
        setActiveConvId(res.conversationId);
      }
      setMessages((prev) => [
        ...prev.filter((m): m is MessageItem => Boolean(m && m.role)),
        ...appended,
      ]);
      if (!overrideQuestion) setInput('');
      setAttachment(null);
      queryClient.invalidateQueries({ queryKey: ['tutor-conversations'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send question.');
    } finally {
      setSending(false);
    }
  };

  const handleConvert = async (
    messageId: number,
    target: 'notebook' | 'flashcards' | 'practice'
  ) => {
    const key = `${messageId}:${target}`;
    if (convertingKey) return;
    setConvertingKey(key);
    try {
      await apiFetch('/api/tutor/convert', {
        method: 'POST',
        body: JSON.stringify({
          messageId,
          target,
          subjectId: subjectId ? Number(subjectId) : null,
        }),
      });
      if (target === 'notebook') {
        queryClient.invalidateQueries({ queryKey: ['notebook'] });
        showToast('Saved insight to Personal Notebook', { variant: 'success' });
      } else if (target === 'flashcards') {
        queryClient.invalidateQueries({ queryKey: ['flashcards'] });
        showToast('Generated flashcards from tutor answer', { variant: 'success' });
      } else {
        queryClient.invalidateQueries({ queryKey: ['questions'] });
        showToast('Created practice quiz in Question Bank', { variant: 'success' });
      }
    } catch (err) {
      showToast('Conversion requires a linked subject or valid message', {
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    } finally {
      setConvertingKey(null);
    }
  };

  const handleCopy = (id: number, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    showToast('Answer copied to clipboard', { variant: 'info' });
    setTimeout(() => setCopiedId(null), 1500);
  };

  const startNewChat = () => {
    setActiveConvId(null);
    setMessages([]);
    setError(null);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:h-[calc(100vh-8.5rem)] min-h-[560px]">
      {/* Conversation Sidebar */}
      <aside className="lg:col-span-3 flex flex-col holo-surface p-4 overflow-hidden max-h-64 lg:max-h-none">
        <button
          type="button"
          onClick={startNewChat}
          className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-cyan-600 px-4 text-xs font-semibold text-white hover:bg-cyan-500 transition-colors"
        >
          <MessageSquarePlus className="h-4 w-4" />
          <span>New Doubt Session</span>
        </button>

        <div className="mt-4 flex-1 overflow-y-auto space-y-1">
          <p className="px-2 pb-1 text-xs font-semibold text-slate-500 dark:text-slate-400">
            Recent Sessions
          </p>
          {!convsData?.conversations?.length ? (
            <p className="px-2 py-4 text-xs text-slate-500 dark:text-slate-400">
              No previous conversations yet.
            </p>
          ) : (
            convsData.conversations.map((c) => (
              <div key={c.id} className="group flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setActiveConvId(c.id)}
                  className={`flex-1 min-w-0 rounded-lg px-3 py-2 text-left text-xs transition-colors truncate ${
                    activeConvId === c.id
                      ? 'bg-cyan-500/15 font-semibold text-cyan-700 dark:text-cyan-300'
                      : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800/60'
                  }`}
                >
                  {c.title}
                </button>
                <button
                  type="button"
                  onClick={() => setPendingDeleteConv({ id: c.id, title: c.title })}
                  aria-label={`Delete ${c.title}`}
                  className="p-1.5 text-slate-400 hover:text-red-500 opacity-80 lg:opacity-0 lg:group-hover:opacity-100 focus:opacity-100 transition-opacity shrink-0"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))
          )}
        </div>
      </aside>

      {/* Main Conversation */}
      <section className="lg:col-span-9 flex flex-col holo-surface overflow-hidden min-h-[480px]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <select
              value={subjectId}
              aria-label="Subject context"
              onChange={(e) => {
                setSubjectId(e.target.value);
                setTopicId('');
              }}
              className="min-h-[38px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-900 dark:border-slate-700 dark:bg-[#070E1D] dark:text-white"
            >
              <option value="">General Academic Assistant</option>
              {(subjectsData?.subjects || []).map((s) => (
                <option key={s.id} value={s.id}>
                  Subject: {s.name}
                </option>
              ))}
            </select>

            {subjectTopics.length > 0 && (
              <select
                value={topicId}
                aria-label="Topic focus"
                onChange={(e) => setTopicId(e.target.value)}
                className="min-h-[38px] max-w-[220px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-900 dark:border-slate-700 dark:bg-[#070E1D] dark:text-white"
              >
                <option value="">All Topics in Subject</option>
                {subjectTopics.map((t) => (
                  <option key={t.id} value={t.id}>
                    Topic: {t.title}
                  </option>
                ))}
              </select>
            )}
          </div>

          <select
            value={mode}
            aria-label="Tutor explanation mode"
            onChange={(e) => setMode(e.target.value)}
            className="min-h-[38px] rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-3 text-xs font-semibold text-cyan-800 dark:text-cyan-200"
          >
            {MODES.map((m) => (
              <option key={m.id} value={m.id}>
                Mode: {m.label}
              </option>
            ))}
          </select>
        </div>

        {/* Feed */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {loadingConv ? (
            <div className="flex h-full items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin text-cyan-500" />
              <span>Loading conversation history...</span>
            </div>
          ) : messages.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center text-center max-w-lg mx-auto space-y-4">
              <img
                src="/src/assets/images/ai_tutor_emblem_1795516889728.jpg"
                alt="StudyAI Tutor"
                className="h-14 w-14 rounded-2xl object-cover"
              />
              <h2 className="text-lg font-bold font-display text-slate-900 dark:text-white">
                Natural Academic Mentor
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                Ask conceptual doubts, step-by-step derivations, code walkthroughs, or attach a question paper image, PDF, or DOCX.
              </p>
              <div className="flex flex-wrap justify-center gap-2 pt-2">
                {[
                  'Explain Bayes Theorem with a clear intuition',
                  'Compare QuickSort and MergeSort time complexity',
                  'Quiz me on key exam traps in this subject',
                ].map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    disabled={sending}
                    onClick={() => sendMessage(sample)}
                    className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs text-slate-700 hover:border-cyan-500/40 dark:border-slate-700 dark:text-slate-300"
                  >
                    {sample}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages
              .filter((msg): msg is MessageItem => Boolean(msg && msg.role))
              .map((msg) => (
                <motion.div
                  key={msg.id}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.16 }}
                  className={`flex flex-col ${
                    msg.role === 'user' ? 'items-end' : 'items-start'
                  }`}
                >
                  <div
                    className={`max-w-3xl rounded-2xl px-4 py-3.5 text-sm leading-relaxed ${
                      msg.role === 'user'
                        ? 'bg-cyan-600 text-white'
                        : 'border border-slate-200 bg-slate-50 text-slate-800 dark:border-slate-800 dark:bg-[#070E1D] dark:text-slate-200'
                    }`}
                  >
                    {msg.attachmentName && (
                      <p className="mb-1.5 text-xs opacity-80 font-mono">
                        Attachment: {msg.attachmentName}
                      </p>
                    )}

                    {msg.role === 'assistant' ? (
                      <RichAcademicContent content={msg.content} />
                    ) : (
                      <div className="whitespace-pre-wrap">{msg.content}</div>
                    )}

                    {msg.role === 'assistant' && (
                      <div className="mt-3 pt-2.5 border-t border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center gap-3">
                        <button
                          type="button"
                          onClick={() => handleCopy(msg.id, msg.content)}
                          className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                        >
                          {copiedId === msg.id ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-emerald-500" />
                              <span>Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3.5 w-3.5" />
                              <span>Copy</span>
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          disabled={Boolean(convertingKey)}
                          onClick={() => handleConvert(msg.id, 'notebook')}
                          className="inline-flex items-center gap-1 text-xs text-cyan-700 hover:underline dark:text-cyan-400 disabled:opacity-50"
                        >
                          <NotebookPen className="h-3.5 w-3.5" />
                          <span>
                            {convertingKey === `${msg.id}:notebook` ? 'Saving...' : 'Save to Notebook'}
                          </span>
                        </button>

                        <button
                          type="button"
                          disabled={Boolean(convertingKey)}
                          onClick={() => handleConvert(msg.id, 'flashcards')}
                          className="inline-flex items-center gap-1 text-xs text-cyan-700 hover:underline dark:text-cyan-400 disabled:opacity-50"
                        >
                          <Layers className="h-3.5 w-3.5" />
                          <span>
                            {convertingKey === `${msg.id}:flashcards`
                              ? 'Building...'
                              : 'Make Flashcards'}
                          </span>
                        </button>

                        <button
                          type="button"
                          disabled={Boolean(convertingKey)}
                          onClick={() => handleConvert(msg.id, 'practice')}
                          className="inline-flex items-center gap-1 text-xs text-cyan-700 hover:underline dark:text-cyan-400 disabled:opacity-50"
                        >
                          <HelpCircle className="h-3.5 w-3.5" />
                          <span>
                            {convertingKey === `${msg.id}:practice`
                              ? 'Creating...'
                              : 'Make Practice Quiz'}
                          </span>
                        </button>
                      </div>
                    )}
                  </div>

                  {msg.role === 'assistant' && msg.followUps && msg.followUps.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-2 max-w-3xl">
                      {msg.followUps.map((f, idx) => (
                        <button
                          key={idx}
                          type="button"
                          disabled={sending}
                          onClick={() => sendMessage(f)}
                          className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:border-cyan-500 hover:text-cyan-600 disabled:opacity-50 dark:border-slate-800 dark:text-slate-400 dark:hover:text-cyan-300"
                        >
                          {f}
                        </button>
                      ))}
                    </div>
                  )}
                </motion.div>
              ))
          )}
          {sending && (
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin text-cyan-500" />
              <span>Thinking through your question...</span>
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>

        {error && (
          <div className="mx-5 mb-2 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
            {error}
          </div>
        )}

        {/* Composer */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendMessage();
          }}
          className="border-t border-slate-200 p-4 dark:border-slate-800"
        >
          {attachment && (
            <div className="mb-2 inline-flex items-center gap-2 rounded-lg bg-slate-100 px-3 py-1 text-xs text-slate-700 dark:bg-slate-800 dark:text-slate-200">
              <span>{attachment.name}</span>
              <button type="button" onClick={() => setAttachment(null)}>
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
          <div className="flex items-center gap-2">
            <input
              ref={fileRef}
              type="file"
              accept=".pdf,.docx,.png,.jpg,.jpeg,.webp,.txt"
              className="hidden"
              onChange={(e) => setAttachment(e.target.files?.[0] || null)}
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              title="Attach image, PDF, or DOCX"
              aria-label="Attach document or image"
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <Paperclip className="h-4 w-4" />
            </button>
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask any doubt, paste code, or describe a problem..."
              className="flex-1 min-w-0 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-800 dark:bg-[#070E1D] dark:text-white"
            />
            <button
              type="submit"
              disabled={sending || (!input.trim() && !attachment)}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-cyan-600 px-4 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-60"
            >
              <Send className="h-4 w-4" />
              <span className="hidden sm:inline">Send</span>
            </button>
          </div>
        </form>
      </section>

      <ConfirmDialog
        open={Boolean(pendingDeleteConv)}
        title="Delete tutor session?"
        description={
          pendingDeleteConv
            ? `Remove "${pendingDeleteConv.title}" and all messages in this conversation?`
            : ''
        }
        confirmLabel="Delete"
        loading={deleteConvMutation.isPending}
        onCancel={() => setPendingDeleteConv(null)}
        onConfirm={() => {
          if (pendingDeleteConv) deleteConvMutation.mutate(pendingDeleteConv.id);
        }}
      />
    </div>
  );
}
