import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { ConfigProvider, theme as antdTheme } from 'antd';
import { Toaster } from 'react-hot-toast';

const STORAGE_KEY = 'themePreference';

const ThemeContext = createContext({
  theme: 'light',
  toggleTheme: () => {},
  setTheme: () => {},
});

function getSystemTheme() {
  if (typeof window === 'undefined' || !window.matchMedia) return 'light';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function readStoredPreference() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY) || localStorage.getItem('theme');
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    /* ignore */
  }
  return null;
}

export function ThemeProvider({ children }) {
  const [theme, setThemeState] = useState(() => readStoredPreference() || getSystemTheme());
  const [explicit, setExplicit] = useState(() => Boolean(readStoredPreference()));

  const applyDomTheme = useCallback((next) => {
    document.documentElement.setAttribute('data-theme', next);
    document.documentElement.style.colorScheme = next;
  }, []);

  useEffect(() => {
    applyDomTheme(theme);
  }, [theme, applyDomTheme]);

  useEffect(() => {
    if (explicit) return undefined;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (event) => {
      setThemeState(event.matches ? 'dark' : 'light');
    };
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, [explicit]);

  const setTheme = useCallback((next) => {
    const value = next === 'dark' ? 'dark' : 'light';
    setExplicit(true);
    setThemeState(value);
    try {
      localStorage.setItem(STORAGE_KEY, value);
      localStorage.setItem('theme', value);
    } catch {
      /* ignore */
    }
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme(theme === 'dark' ? 'light' : 'dark');
  }, [setTheme, theme]);

  const value = useMemo(
    () => ({ theme, toggleTheme, setTheme }),
    [theme, toggleTheme, setTheme]
  );

  const isDark = theme === 'dark';

  const antdTokens = useMemo(
    () => ({
      algorithm: isDark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
      token: {
        colorPrimary: isDark ? '#5f9b7d' : '#2f5d4a',
        colorInfo: isDark ? '#5f9b7d' : '#2f5d4a',
        colorSuccess: isDark ? '#6fbf8c' : '#3d7a5c',
        colorWarning: isDark ? '#d4a574' : '#a67c52',
        colorError: isDark ? '#e07070' : '#c44949',
        colorBgBase: isDark ? '#141a17' : '#f5f2ea',
        colorBgContainer: isDark ? '#1c2420' : '#fffcf7',
        colorBgElevated: isDark ? '#232c27' : '#ffffff',
        colorBorder: isDark ? '#334039' : '#e4e0d6',
        colorText: isDark ? '#e8ebe6' : '#1f2a24',
        colorTextSecondary: isDark ? '#9aa39c' : '#6b756f',
        borderRadius: 10,
        fontFamily: "'DM Sans', Inter, -apple-system, BlinkMacSystemFont, sans-serif",
        controlOutline: isDark ? 'rgba(95, 155, 125, 0.35)' : 'rgba(47, 93, 74, 0.28)',
      },
      components: {
        Layout: {
          bodyBg: isDark ? '#141a17' : '#f5f2ea',
          headerBg: isDark ? '#1c2420' : '#fffcf7',
          siderBg: isDark ? '#1c2420' : '#fffcf7',
        },
        Menu: {
          itemBg: 'transparent',
          subMenuItemBg: 'transparent',
        },
        Table: {
          headerBg: isDark ? '#232c27' : '#f3efe6',
        },
        Modal: {
          contentBg: isDark ? '#1c2420' : '#fffcf7',
          headerBg: isDark ? '#1c2420' : '#fffcf7',
        },
        Drawer: {
          colorBgElevated: isDark ? '#1c2420' : '#fffcf7',
        },
        Card: {
          colorBgContainer: isDark ? '#1c2420' : '#fffcf7',
        },
        Input: {
          activeBorderColor: isDark ? '#5f9b7d' : '#2f5d4a',
          hoverBorderColor: isDark ? '#5f9b7d' : '#2f5d4a',
        },
      },
    }),
    [isDark]
  );

  const toastStyle = useMemo(
    () => ({
      background: isDark ? '#1c2420' : '#fffcf7',
      color: isDark ? '#e8ebe6' : '#1f2a24',
      borderRadius: '12px',
      border: `1px solid ${isDark ? '#334039' : '#e4e0d6'}`,
      fontSize: '13px',
      fontWeight: 600,
      boxShadow: isDark
        ? '0 12px 32px rgba(0, 0, 0, 0.45)'
        : '0 12px 32px rgba(38, 51, 45, 0.12)',
    }),
    [isDark]
  );

  return (
    <ThemeContext.Provider value={value}>
      <ConfigProvider theme={antdTokens}>
        {children}
        <Toaster
          position="top-right"
          toastOptions={{
            duration: 3500,
            style: toastStyle,
            className: 'app-toast',
            success: {
              iconTheme: { primary: isDark ? '#5f9b7d' : '#2f5d4a', secondary: '#fff' },
            },
            error: {
              iconTheme: { primary: isDark ? '#e07070' : '#c44949', secondary: '#fff' },
            },
          }}
        />
      </ConfigProvider>
    </ThemeContext.Provider>
  );
}

export const useTheme = () => useContext(ThemeContext);
export default ThemeContext;
