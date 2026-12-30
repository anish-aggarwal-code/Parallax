import { useCallback, useEffect, useRef, useState } from 'react'
import LandingPage from './components/LandingPage'
import AnalysisPipelinePage from './pages/AnalysisPipelinePage'
import TacticalBoardPage from './pages/TacticalBoardPage'
import { getCloud9SelfScoutPayload, getSyntheticSelfScoutDemoPayload } from './data/dataAdapter'

export default function App() {
  const [activePage, setActivePage] = useState('page-1')
  const [pendingFile, setPendingFile] = useState(null)
  const [pendingFiles, setPendingFiles] = useState(null)
  const [pendingPayload, setPendingPayload] = useState(null)
  const [matchPayload, setMatchPayload] = useState(null)
  const matchPayloadRef = useRef(null)

  useEffect(() => {
    matchPayloadRef.current = matchPayload
  }, [matchPayload])

  useEffect(() => {
    const rootUrl = window.location.pathname + window.location.search
    // Normalize initial load (including direct /#board visits with no loaded match) onto root landing state
    window.history.replaceState({ view: 'landing' }, '', rootUrl)

    const onPopState = (event) => {
      const targetIsBoard =
        event.state?.view === 'board' || window.location.hash === '#board'

      if (targetIsBoard && matchPayloadRef.current) {
        setPendingFile(null)
        setPendingFiles(null)
        setPendingPayload(null)
        setActivePage('page-3')
        window.scrollTo(0, 0)
        return
      }

      if (targetIsBoard && !matchPayloadRef.current) {
        window.history.replaceState({ view: 'landing' }, '', rootUrl)
      }

      setPendingFile(null)
      setPendingFiles(null)
      setPendingPayload(null)
      setActivePage('page-1')
      window.scrollTo(0, 0)
    }

    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  const enterBoard = useCallback((payload) => {
    setPendingFile(null)
    setPendingFiles(null)
    setPendingPayload(null)
    setMatchPayload(payload)
    matchPayloadRef.current = payload
    setActivePage('page-3')
    if (window.location.hash !== '#board') {
      window.history.pushState({ view: 'board' }, '', '#board')
    }
    window.scrollTo(0, 0)
  }, [])

  const openSelfScoutDemo = useCallback(() => {
    const availablePayload = getCloud9SelfScoutPayload()
    enterBoard(availablePayload || getSyntheticSelfScoutDemoPayload())
  }, [enterBoard])

  const handleFileSelected = useCallback((fileOrFiles) => {
    const list = Array.isArray(fileOrFiles)
      ? fileOrFiles.filter(Boolean)
      : fileOrFiles
        ? [fileOrFiles]
        : []
    if (list.length === 0) return
    setPendingFile(list.length === 1 ? list[0] : null)
    setPendingFiles(list.length > 1 ? list : null)
    setPendingPayload(null)
    setActivePage('page-2')
  }, [])

  const handleMatchLoaded = useCallback(
    (payload) => {
      // Built-in interactive sample & aggregate VCT case study bypass Page 2 and open #board directly
      if (
        payload?.isSample ||
        payload?.isAggregateCaseStudy ||
        payload?.data?.dataMode === 'aggregate_vct_case_study'
      ) {
        enterBoard(payload)
        return
      }
      // Other non-sample payloads (pasted JSON / cached match) route through Page 2 pipeline
      setPendingFile(null)
      setPendingFiles(null)
      setPendingPayload(payload)
      setActivePage('page-2')
    },
    [enterBoard],
  )

  const handlePipelineComplete = useCallback(
    (completedPayload) => {
      enterBoard(completedPayload)
    },
    [enterBoard],
  )

  const handleReturnToLanding = useCallback(() => {
    setPendingFile(null)
    setPendingFiles(null)
    setPendingPayload(null)
    if (window.history.state?.view === 'board') {
      window.history.back()
      return
    }
    if (window.location.hash === '#board') {
      window.history.replaceState(
        { view: 'landing' },
        '',
        window.location.pathname + window.location.search,
      )
    }
    setActivePage('page-1')
    window.scrollTo(0, 0)
  }, [])

  if (activePage === 'page-2') {
    return (
      <AnalysisPipelinePage
        file={pendingFile}
        files={pendingFiles}
        initialPayload={pendingPayload}
        onComplete={handlePipelineComplete}
        onCancel={handleReturnToLanding}
      />
    )
  }

  if (activePage === 'page-3' && matchPayload) {
    return (
      <TacticalBoardPage
        key={matchPayload.importedAt || matchPayload.filename || 'match'}
        payload={matchPayload}
        onReturnToImport={handleReturnToLanding}
        onTrySample={handleMatchLoaded}
        onSeriesPayload={enterBoard}
        onSelfScoutCloud9={openSelfScoutDemo}
      />
    )
  }

  return (
    <LandingPage
      onMatchLoaded={handleMatchLoaded}
      onFileSelected={handleFileSelected}
      onSelfScoutCloud9={openSelfScoutDemo}
    />
  )
}
