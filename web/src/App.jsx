import { useCallback, useState } from 'react'
import LandingPage from './components/LandingPage'
import AnalysisPipelinePage from './pages/AnalysisPipelinePage'
import TacticalBoardPage from './pages/TacticalBoardPage'

export default function App() {
  const [activePage, setActivePage] = useState('page-1')
  const [pendingFile, setPendingFile] = useState(null)
  const [pendingPayload, setPendingPayload] = useState(null)
  const [matchPayload, setMatchPayload] = useState(null)

  const handleFileSelected = useCallback((file) => {
    setPendingFile(file)
    setPendingPayload(null)
    setActivePage('page-2')
  }, [])

  const handleMatchLoaded = useCallback((payload) => {
    // "Try a sample" bypasses Page 2 and routes directly to Page 3
    if (payload?.isSample) {
      setPendingFile(null)
      setPendingPayload(null)
      setMatchPayload(payload)
      setActivePage('page-3')
      return
    }
    // Other non-sample payloads (pasted JSON / cached match) route through Page 2 pipeline
    setPendingFile(null)
    setPendingPayload(payload)
    setActivePage('page-2')
  }, [])

  const handlePipelineComplete = useCallback((completedPayload) => {
    setPendingFile(null)
    setPendingPayload(null)
    setMatchPayload(completedPayload)
    setActivePage('page-3')
  }, [])

  const handleReturnToLanding = useCallback(() => {
    setPendingFile(null)
    setPendingPayload(null)
    setActivePage('page-1')
  }, [])

  if (activePage === 'page-2') {
    return (
      <AnalysisPipelinePage
        file={pendingFile}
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
      />
    )
  }

  return (
    <LandingPage
      onMatchLoaded={handleMatchLoaded}
      onFileSelected={handleFileSelected}
    />
  )
}
