'use client'
import { ttsErrorMessage } from '@/lib/audio/tts-error'

import { useState, useRef, useCallback, useEffect } from 'react'
import { toast } from 'sonner'
import { Mic, MicOff, Loader2, Clock, Camera, BookOpen, MessageSquare, CheckCircle2, ChevronRight, RotateCcw, Volume2 } from 'lucide-react'
import { AudioRecorder, RECORDING_CONVERSION_RETRY } from '@/lib/audio/wav-encoder'
import { RecordingUpload } from '@/components/audio/recording-upload'
import { mergeHskkWavBlobs } from '@/lib/hskk/wav'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { cn } from '@/lib/utils/cn'
import { getRandomTest, type HSKKLevel, type HSKKTestContent } from '@/lib/hskk/content'

type Phase = 'select' | 'read-prep' | 'read-record' | 'qa-intro' | 'qa-record' | 'picture-prep' | 'picture-record' | 'submitting' | 'submit-error' | 'result'

interface HSKKResult {
  test_id: string
  transcripts: { read: string; qa: string; picture: string }
  scores: {
    pronunciation: number | null
    fluency: number | null
    grammar: number
    vocabulary: number
    content: number
  }
  total_score: number
  predicted_pass: null
  major_issues: Array<{
    dimension: string
    issue: string
    example: string
    correction: string
  }>
  strengths: string[]
  overall_feedback: string
}

export function HSKKClient({ tests }: { tests: HSKKTestContent[] }) {
  const [phase, setPhase] = useState<Phase>('select')
  const [selectedTest, setSelectedTest] = useState<HSKKTestContent | null>(null)
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState(0)
  const [audioRecorder] = useState(() => new AudioRecorder())
  const [isRecording, setIsRecording] = useState(false)
  const [audioLevel, setAudioLevel] = useState(0)
  const [countdown, setCountdown] = useState(0)
  const [recordings, setRecordings] = useState<{
    read?: Blob
    qa: Blob[]
    picture?: Blob
  }>({ qa: [] })
  const [result, setResult] = useState<HSKKResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const countdownRef = useRef<NodeJS.Timeout | null>(null)
  const submittingRef = useRef(false)
  const recordingActionRef = useRef(false)

  useEffect(() => {
    audioRecorder.onAudioLevel = setAudioLevel
    return () => {
      audioRecorder.cancel()
      if (countdownRef.current) clearInterval(countdownRef.current)
    }
  }, [audioRecorder])

  // 倒计时
  const startCountdown = useCallback((seconds: number, onComplete: () => void) => {
    setCountdown(seconds)
    if (countdownRef.current) clearInterval(countdownRef.current)
    const deadline = Date.now() + seconds * 1000
    countdownRef.current = setInterval(() => {
      const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
      setCountdown(remaining)
      if (!remaining) {
        if (countdownRef.current) clearInterval(countdownRef.current)
        countdownRef.current = null
        onComplete()
      }
    }, 1000)
  }, [])

  // 开始录音
  const startRecording = useCallback(async () => {
    if (recordingActionRef.current || isRecording) return
    recordingActionRef.current = true
    try {
      await audioRecorder.start()
      setIsRecording(true)
    } catch {
      toast.error('Microphone access denied')
      setError('Please allow microphone access')
    } finally {
      recordingActionRef.current = false
    }
  }, [audioRecorder, isRecording])

  // 停止录音
  const stopRecording = useCallback(async (): Promise<Blob | null> => {
    if (recordingActionRef.current || !isRecording) return null
    recordingActionRef.current = true
    try {
      const result = await audioRecorder.stop()
      setIsRecording(false)
      if (!result || result.blob.size < 1000 || result.duration < 0.3) {
        toast.error('录音太短或没收到声音，请检查麦克风权限后重试')
        return null
      }
      return result.blob
    } catch {
      setIsRecording(false)
      toast.error(RECORDING_CONVERSION_RETRY)
      return null
    } finally {
      recordingActionRef.current = false
    }
  }, [audioRecorder, isRecording])

  // 选择级别
  const handleSelectLevel = (level: HSKKLevel) => {
    const test = tests.some(t => t.level === level) ? getRandomTest(level) : undefined
    if (!test) return
    setSelectedTest(test)
    setRecordings({ qa: [] })
    setCurrentQuestionIndex(0)
    setResult(null)
    setError(null)
    setPhase('read-prep')
    startCountdown(test.readAloud.preparationTime, () => setPhase('read-record'))
  }

  const acceptRead = (blob: Blob) => {
    setError(null)
    setRecordings(prev => ({ ...prev, read: blob }))
    setPhase('qa-intro')
  }
  const acceptQa = (blob: Blob) => {
    setError(null)
    setRecordings(prev => ({ ...prev, qa: [...prev.qa, blob] }))
    if (selectedTest && currentQuestionIndex < selectedTest.qa.questions.length - 1) {
      setCurrentQuestionIndex(prev => prev + 1)
    } else {
      setPhase('picture-prep')
      if (selectedTest) startCountdown(selectedTest.pictureDescription.preparationTime, () => setPhase('picture-record'))
    }
  }
  const acceptPicture = async (blob: Blob) => {
    setError(null)
    setRecordings(prev => ({ ...prev, picture: blob }))
    await handleSubmit(blob)
  }
  const handleReadRecorded = async () => { const blob = await stopRecording(); if (blob) acceptRead(blob) }
  const handleQaRecorded = async () => { const blob = await stopRecording(); if (blob) acceptQa(blob) }
  const handlePictureRecorded = async () => { const blob = await stopRecording(); if (blob) await acceptPicture(blob) }

  // 提交评分
  const handleSubmit = async (pictureRecording?: Blob) => {
    if (submittingRef.current) return
    const picture = pictureRecording || recordings.picture
    if (!selectedTest || !recordings.read || !picture || recordings.qa.length !== selectedTest.qa.questions.length) {
      toast.error('Missing recordings')
      return
    }

    submittingRef.current = true
    setError(null)
    setPhase('submitting')

    try {
      const qaBlob = await mergeHskkWavBlobs(recordings.qa)

      const formData = new FormData()
      formData.append('section_read', recordings.read, 'read.wav')
      formData.append('section_qa', qaBlob, 'qa.wav')
      formData.append('section_picture', picture, 'picture.wav')
      formData.append('level', selectedTest.level)
      formData.append('test_variant', String(selectedTest.variant))

      const res = await fetch('/api/hskk/submit', {
        method: 'POST',
        body: formData
      })

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}))
        throw new Error(errData.error || 'Scoring failed')
      }

      const data = await res.json()
      setResult(data)
      setPhase('result')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Scoring failed')
      setPhase('submit-error')
    } finally {
      submittingRef.current = false
    }
  }

  // 重置
  const handleReset = () => {
    if (countdownRef.current) clearInterval(countdownRef.current)
    countdownRef.current = null
    audioRecorder.cancel()
    setIsRecording(false)
    setPhase('select')
    setSelectedTest(null)
    setRecordings({ qa: [] })
    setCurrentQuestionIndex(0)
    setResult(null)
    setError(null)
  }

  // ============ 渲染 ============

  if (phase === 'select') {
    return <LevelSelect tests={tests} onSelect={handleSelectLevel} />
  }

  if (phase === 'result' && result) {
    return <ResultView result={result} onReset={handleReset} />
  }

  if (!selectedTest) return null

  if (phase === 'submit-error') {
    return <div className="mx-auto max-w-2xl space-y-4 py-12 text-center">
      <h2 className="text-xl font-bold">Could not score this practice</h2>
      <p role="alert">{error}</p>
      <p className="text-sm text-muted-foreground">Your recordings are still available in this page. Retry without recording again, or start a new practice.</p>
      <div className="flex justify-center gap-3">
        <Button onClick={() => void handleSubmit()}>Retry submission</Button>
        <Button variant="outline" onClick={handleReset}>Start over</Button>
      </div>
    </div>
  }

  // 朗读准备
  if (phase === 'read-prep') {
    return (
      <PrepScreen
        title="Section 1: Read Aloud"
        icon={<BookOpen className="h-6 w-6" />}
        countdown={countdown}
        onReady={() => { if (countdownRef.current) clearInterval(countdownRef.current); countdownRef.current = null; setPhase('read-record') }}
        content={
          <div>
            <p className="mb-4 text-sm text-muted-foreground">请朗读下面这段文字。准备时间结束后，请点击录音按钮或上传录音。</p>
            <div className="rounded-lg bg-rice p-6 cn-font text-lg leading-relaxed">
              {selectedTest.readAloud.passage}
            </div>
          </div>
        }
      />
    )
  }

  // 朗读录音
  if (phase === 'read-record') {
    return (
      <RecordScreen
        title="Reading Aloud"
        icon={<BookOpen className="h-6 w-6" />}
        isRecording={isRecording}
        audioLevel={audioLevel}
        onStart={startRecording}
        onStop={handleReadRecorded}
        onUpload={acceptRead}
        uploadId="hskk-read-upload"
        instruction="Read the passage aloud clearly"
        showPassage={selectedTest.readAloud.passage}
      />
    )
  }

  // Q&A 介绍
  if (phase === 'qa-intro') {
    return (
      <div className="mx-auto max-w-2xl space-y-6">
        <Card>
          <CardContent className="p-8 text-center">
            <MessageSquare className="mx-auto mb-4 h-12 w-12 text-vermilion" />
            <h2 className="mb-2 text-2xl font-bold">Section 2: Q&A</h2>
            <p className="mb-6 text-muted-foreground">
              You will hear {selectedTest.qa.questions.length} questions. Answer each one in Chinese.
            </p>
            <Button
              variant="primary"
              size="lg"
              onClick={() => {
                setCurrentQuestionIndex(0)
                setPhase('qa-record')
              }}
            >
              Start Q&A <ChevronRight className="h-4 w-4" />
            </Button>
          </CardContent>
        </Card>
      </div>
    )
  }

  // Q&A 录音
  if (phase === 'qa-record') {
    const question = selectedTest.qa.questions[currentQuestionIndex]
    return (
      <RecordScreen
        title={`Q&A ${currentQuestionIndex + 1}/${selectedTest.qa.questions.length}`}
        icon={<MessageSquare className="h-6 w-6" />}
        isRecording={isRecording}
        audioLevel={audioLevel}
        onStart={startRecording}
        key={`qa-${currentQuestionIndex}`}
        onStop={handleQaRecorded}
        onUpload={acceptQa}
        uploadId="hskk-qa-upload"
        instruction="Answer the question in Chinese"
        showQuestion={question.question}
        ttsText={question.question}
        progress={`Question ${currentQuestionIndex + 1} of ${selectedTest.qa.questions.length}`}
      />
    )
  }

  // 看图准备
  if (phase === 'picture-prep') {
    return (
      <PrepScreen
        title="Section 3: Picture Description"
        icon={<Camera className="h-6 w-6" />}
        countdown={countdown}
        onReady={() => { if (countdownRef.current) clearInterval(countdownRef.current); countdownRef.current = null; setPhase('picture-record') }}
        content={
          <div>
            <p className="mb-4 text-sm text-muted-foreground">请看图片，描述你看到的内容。准备时间结束后，请点击录音按钮或上传录音。</p>
            <img
              src={selectedTest.pictureDescription.imageUrl}
              alt="Picture to describe"
              className="mx-auto max-h-80 rounded-lg shadow-md"
            />
            <p className="mt-4 text-center text-sm text-muted-foreground">{selectedTest.pictureDescription.prompt}</p>
          </div>
        }
      />
    )
  }

  // 看图录音
  if (phase === 'picture-record') {
    return (
      <RecordScreen
        title="Picture Description"
        icon={<Camera className="h-6 w-6" />}
        isRecording={isRecording}
        audioLevel={audioLevel}
        onStart={startRecording}
        onStop={handlePictureRecorded}
        onUpload={acceptPicture}
        uploadId="hskk-picture-upload"
        instruction="Describe the picture in Chinese"
        showImage={selectedTest.pictureDescription.imageUrl}
      />
    )
  }

  // 提交中
  if (phase === 'submitting') {
    return (
      <div className="mx-auto max-w-md py-20 text-center">
        <Loader2 className="mx-auto mb-4 h-12 w-12 animate-spin text-vermilion" />
        <h2 className="mb-2 text-xl font-bold">Scoring your practice...</h2>
        <p className="text-muted-foreground">
          AI is reviewing the grammar, vocabulary and content of your transcript.
          This takes about 20-30 seconds.
        </p>
        <div className="mt-8 space-y-2 text-left text-sm text-muted-foreground">
          <p>✓ Transcribing speech...</p>
          <p>✓ Reviewing transcript content...</p>
          <p>✓ Evaluating grammar...</p>
          <p>✓ Scoring content...</p>
        </div>
      </div>
    )
  }

  return null
}

// ============ 级别选择 ============

function LevelSelect({ tests, onSelect }: { tests: HSKKTestContent[]; onSelect: (level: HSKKLevel) => void }) {
  const levels: { id: HSKKLevel; name: string; description: string; difficultyLabel: string }[] = [
    { id: 'beginner', name: 'Beginner', description: 'Basic daily conversation', difficultyLabel: 'Easier prompts' },
    { id: 'intermediate', name: 'Intermediate', description: 'Express opinions on familiar topics', difficultyLabel: 'More complex prompts' },
    { id: 'advanced', name: 'Advanced', description: 'Discuss complex topics fluently', difficultyLabel: 'Challenging prompts' }
  ]

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <div className="text-center">
        <h1 className="text-3xl font-bold tracking-tight">Speaking Practice</h1>
        <p className="mt-2 text-muted-foreground">
          Build speaking skills relevant to HSKK with feedback on recognized grammar, vocabulary, and content.
        </p>
      </div>

      <p className="rounded-lg border bg-muted/30 p-4 text-sm text-muted-foreground">
        This is supplementary speaking practice, not a full HSKK mock exam. Its activities,
        question counts, and timing do not reproduce an official exam. These difficulty labels
        are internal practice levels, not an official level placement or pass prediction.
        Check the current format for your exam level and date with your test center.
      </p>

      <div className="grid gap-4">
        {levels.map(level => {
          const testCount = tests.filter(t => t.level === level.id).length
          return (
            <button
              type="button"
              key={level.id}
              className="flex w-full items-center justify-between rounded-lg border bg-card p-6 text-left text-card-foreground shadow-sm transition-shadow hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vermilion focus-visible:ring-offset-2"
              onClick={() => onSelect(level.id)}
            >
              <span>
                <span className="mb-1 flex items-center gap-2">
                  <span className="text-xl font-bold">{level.name}</span>
                  <span className="rounded-full bg-vermilion/10 px-2 py-0.5 text-xs font-medium text-vermilion">
                    {level.difficultyLabel}
                  </span>
                </span>
                <span className="block text-muted-foreground">{level.description}</span>
                <span className="mt-1 block text-xs text-muted-foreground">{testCount} practice sets available</span>
              </span>
              <ChevronRight aria-hidden="true" className="h-6 w-6 shrink-0 text-muted-foreground" />
            </button>
          )
        })}
      </div>

      <Card className="border-dashed">
        <CardContent className="p-4 text-center text-sm text-muted-foreground">
          <Clock className="mx-auto mb-2 h-5 w-5" />
          Each practice has 3 activities: read aloud, answer questions, and describe a picture.
        </CardContent>
      </Card>
    </div>
  )
}

// ============ 准备画面 ============

function PrepScreen({ title, icon, countdown, content, onReady }: { title: string; icon: React.ReactNode; countdown: number; content: React.ReactNode; onReady: () => void }) {
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="flex items-center gap-3">
        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-vermilion/10 text-vermilion">
          {icon}
        </div>
        <h2 className="text-2xl font-bold">{title}</h2>
      </div>

      <Card>
        <CardContent className="p-6">
          {content}
        </CardContent>
      </Card>

      <div className="text-center">
        <p className="mb-2 text-sm text-muted-foreground">Recording step opens in</p>
        <div className="inline-flex h-16 w-16 items-center justify-center rounded-full bg-vermilion text-2xl font-bold text-white">
          {countdown}
        </div>
        <div className="mt-4"><Button variant="outline" onClick={onReady}>Ready now</Button></div>
      </div>
    </div>
  )
}

// ============ 录音画面 ============

function RecordScreen({ title, icon, isRecording, audioLevel, onStart, onStop, onUpload, uploadId, instruction, showPassage, showQuestion, showImage, progress, ttsText }: {
  title: string
  icon: React.ReactNode
  isRecording: boolean
  audioLevel: number
  onStart: () => void
  onStop: () => void
  onUpload: (file: File) => void | Promise<void>
  uploadId: string
  instruction: string
  showPassage?: string
  showQuestion?: string
  showImage?: string
  progress?: string
  ttsText?: string
}) {
  const [ttsState, setTtsState] = useState<'loading' | 'ready' | 'playing' | 'done' | 'error'>(ttsText ? 'loading' : 'done')
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const playAttempt = useRef(0)
  const autoplayTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const [ttsError, setTtsError] = useState('')

  const cancelAutoplay = useCallback(() => {
    if (autoplayTimer.current !== null) {
      clearTimeout(autoplayTimer.current)
      autoplayTimer.current = null
    }
  }, [])

  // A media error means that the visible question is the usable fallback.
  const handleAudioError = useCallback(() => {
    cancelAutoplay()
    playAttempt.current += 1
    setTtsState('error')
  }, [cancelAutoplay])

  const playQuestion = useCallback((manual: boolean) => {
    cancelAutoplay()
    const audio = audioRef.current
    if (!audio) {
      handleAudioError()
      return
    }
    const attempt = ++playAttempt.current
    setTtsState('playing')
    // Set playing before the promise settles. A late rejection must not undo
    // an ended event, a real media error, another attempt or unmount.
    void audio.play().catch(() => {
      if (attempt !== playAttempt.current) return
      if (manual) handleAudioError()
      else setTtsState('ready') // Autoplay may be blocked; allow a manual retry.
    })
  }, [cancelAutoplay, handleAudioError])

  // 加载 TTS 音频
  useEffect(() => {
    if (!ttsText) {
      setTtsState('done')
      return
    }

    let cancelled = false
    const audio = audioRef.current
    setTtsState('loading'); setTtsError('')

    async function fetchTTS() {
      try {
        const res = await fetch('/api/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: ttsText })
        })

        const data = await res.json()
        if (!res.ok) throw new Error(ttsErrorMessage(data))

        if (cancelled) return

        if (data.audio && audio) {
          audio.src = `data:audio/mp3;base64,${data.audio}`
          setTtsState('ready')
          autoplayTimer.current = setTimeout(() => {
            if (!cancelled) playQuestion(false)
          }, 300)
        } else {
          setTtsState('error')
        }
      } catch (error) {
        if (!cancelled) { setTtsState('error'); setTtsError(error instanceof Error ? error.message : ttsErrorMessage(null)) }
      }
    }

    fetchTTS()
    return () => {
      cancelled = true
      cancelAutoplay()
      playAttempt.current += 1
      audio?.pause()
    }
  }, [ttsText, playQuestion, cancelAutoplay])

  function handleAudioEnded() {
    cancelAutoplay()
    playAttempt.current += 1
    setTtsState('done')
  }

  function replayAudio() {
    if (!isRecording && ttsState !== 'playing') playQuestion(true)
  }

  // TTS 未完成时不允许录音
  const canRecord = ttsState === 'done' || ttsState === 'error'

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-vermilion/10 text-vermilion">
            {icon}
          </div>
          <h2 className="text-xl font-bold">{title}</h2>
        </div>
        {progress && <span className="text-sm text-muted-foreground">{progress}</span>}
      </div>

      {showPassage && (
        <div className="rounded-lg bg-rice p-4 cn-font text-base leading-relaxed">
          {showPassage}
        </div>
      )}

      {showQuestion && (
        <Card className="border-vermilion/30 bg-vermilion/5">
          <CardContent className="p-6 text-center">
            <p className="text-lg font-medium">{showQuestion}</p>
            {/* TTS 播放状态 */}
            {ttsText && ttsState === 'loading' && (
              <div className="mt-3 flex items-center justify-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                Loading audio...
              </div>
            )}
            {ttsText && (ttsState === 'ready' || ttsState === 'playing' || ttsState === 'done') && (
              <button
                type="button"
                onClick={replayAudio}
                disabled={isRecording || ttsState === 'playing'}
                className="mt-3 flex items-center gap-1 text-sm text-vermilion hover:underline"
              >
                <Volume2 className="h-4 w-4" />
                {ttsState === 'playing' ? 'Playing...' : 'Replay question'}
              </button>
            )}
            {ttsError && <p role="alert" className="text-sm text-amber-700">{ttsError}</p>}
            {ttsText && ttsState === 'error' && (
              <p className="mt-3 text-xs text-muted-foreground">Audio unavailable. Please read the question above.</p>
            )}
          </CardContent>
        </Card>
      )}

      {showImage && (
        <img src={showImage} alt="Describe this" className="mx-auto max-h-60 rounded-lg shadow-md" />
      )}

      <div className="flex flex-col items-center gap-4 py-8">
        {/* 音量波形 */}
        {isRecording && (
          <div className="flex h-8 items-center gap-1">
            {[...Array(20)].map((_, i) => (
              <div
                key={i}
                className="w-1 rounded-full bg-vermilion transition-all"
                style={{
                  height: `${Math.max(4, Math.min(32, audioLevel * 40 * (1 - Math.abs(i - 10) / 10)))}px`
                }}
              />
            ))}
          </div>
        )}

        {/* 录音按钮 */}
        <button
          aria-label={isRecording ? 'Stop recording' : 'Start recording'}
          onClick={isRecording ? onStop : (canRecord ? onStart : undefined)}
          disabled={!canRecord && !isRecording}
          className={cn(
            'flex h-20 w-20 items-center justify-center rounded-full shadow-lg transition-all',
            isRecording
              ? 'scale-110 animate-pulse bg-vermilion-deep text-white'
              : canRecord
                ? 'bg-vermilion text-white hover:scale-105'
                : 'bg-muted text-muted-foreground cursor-not-allowed'
          )}
        >
          {isRecording ? <MicOff className="h-8 w-8" /> : <Mic className="h-8 w-8" />}
        </button>

        <p className="text-sm text-muted-foreground">
          {isRecording
            ? 'Click to stop recording'
            : !canRecord
              ? 'Listen to the question first...'
              : instruction}
        </p>
        <RecordingUpload id={uploadId} onUpload={onUpload} disabled={isRecording || !canRecord}
          help="WAV · 16 kHz · mono · 16-bit PCM · 0.3–120 seconds per answer. All recordings are sent for recognition and use your speaking-practice allowance after the final section." />
      </div>

      {/* 隐藏的 audio 元素 */}
      <audio ref={audioRef} onEnded={handleAudioEnded} onError={handleAudioError} />
    </div>
  )
}

// ============ 结果展示 ============

function ResultView({ result, onReset }: { result: HSKKResult; onReset: () => void }) {
  const dimensions = [
    { label: 'Grammar', value: result.scores.grammar, cn: '语法' },
    { label: 'Vocabulary', value: result.scores.vocabulary, cn: '词汇' },
    { label: 'Content', value: result.scores.content, cn: '内容' }
  ]

  const scoreColor = (v: number) => v >= 80 ? 'text-jade' : v >= 60 ? 'text-gold' : 'text-vermilion'
  const barColor = (v: number) => v >= 80 ? 'bg-jade' : v >= 60 ? 'bg-gold' : 'bg-vermilion'

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      {/* 总分 */}
      <Card className="border-2">
        <CardContent className="p-8 text-center">
          <div className={cn('text-5xl font-bold', scoreColor(result.total_score))}>
            {result.total_score}
            <span className="text-2xl text-muted-foreground">/100</span>
          </div>
          <p className="mt-2 text-lg font-semibold">
            Transcript content practice score
          </p>
          <p className="mt-1 text-sm text-muted-foreground">{result.overall_feedback}</p>
          <p className="mt-2 text-sm text-muted-foreground">Not an official HSKK score or pass prediction. Pronunciation and fluency are not assessed. Speech recognition may make mistakes.</p>
        </CardContent>
      </Card>

      {/* 5 维度分数 */}
      <div className="grid gap-4 sm:grid-cols-3">
        {dimensions.map(dim => (
          <Card key={dim.label}>
            <CardContent className="p-4 text-center">
              <div className="mx-auto mb-2 h-2 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className={cn('h-full rounded-full transition-all', barColor(dim.value))}
                  style={{ width: `${dim.value}%` }}
                />
              </div>
              <div className={cn('text-2xl font-bold', scoreColor(dim.value))}>{dim.value}</div>
              <div className="text-xs text-muted-foreground">{dim.label}</div>
              <div className="cn-font text-xs text-muted-foreground">{dim.cn}</div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* 主要问题 */}
      {result.major_issues.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Areas to Improve</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {result.major_issues.map((issue, i) => (
              <div key={i} className="border-l-2 border-vermilion/40 pl-3">
                <div className="flex items-center gap-2">
                  <span className="rounded-full bg-vermilion/10 px-2 py-0.5 text-xs font-medium text-vermilion">
                    {issue.dimension}
                  </span>
                </div>
                <p className="mt-1 text-sm font-medium">{issue.issue}</p>
                <p className="text-sm text-muted-foreground">
                  You said: <span className="text-vermilion">{issue.example}</span>
                </p>
                <p className="text-sm text-jade">
                  Better: {issue.correction}
                </p>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* 优点 */}
      {result.strengths.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg text-jade">Your Strengths ✓</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-1">
              {result.strengths.map((s, i) => (
                <li key={i} className="flex items-center gap-2 text-sm">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-jade" />
                  {s}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {/* 转录 */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Your Transcripts</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div>
            <p className="text-xs font-medium text-muted-foreground">Section 1: Read Aloud</p>
            <p className="cn-font text-sm">{result.transcripts.read}</p>
          </div>
          <div>
            <p className="text-xs font-medium text-muted-foreground">Section 2: Q&A</p>
            <p className="cn-font text-sm">{result.transcripts.qa}</p>
          </div>
          <div>
            <p className="text-xs font-medium text-muted-foreground">Section 3: Picture Description</p>
            <p className="cn-font text-sm">{result.transcripts.picture}</p>
          </div>
        </CardContent>
      </Card>

      {/* 操作 */}
      <div className="flex gap-3">
        <Button variant="primary" size="lg" className="flex-1" onClick={onReset}>
          <RotateCcw className="h-4 w-4" />
          Try Another Practice
        </Button>
      </div>
    </div>
  )
}
