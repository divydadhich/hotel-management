import { useEffect } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { SocketProvider } from './context/SocketContext';
import { ThemeProvider } from './context/ThemeContext';
import { fetchCurrentUser, restoreStaffSession } from './store/slices/authSlice';
import AppRoutes from './routes/index';
import { FullPageSpinner } from './components/common/Spinner';
import ErrorBoundary from './components/common/ErrorBoundary';

function App() {
  const dispatch = useDispatch();
  const { isRestoring } = useSelector((state) => state.auth);

  useEffect(() => {
    if (restoreStaffSession) {
      dispatch(fetchCurrentUser());
    }
  }, [dispatch]);

  return (
    <ErrorBoundary>
      <ThemeProvider>
        <SocketProvider>
          {isRestoring ? <FullPageSpinner /> : <AppRoutes />}
        </SocketProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;