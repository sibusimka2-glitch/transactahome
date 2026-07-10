import { createContext, useContext, useEffect, useState } from "react";
import { useGetMe } from "@workspace/api-client-react";

interface AuthContextType {
  user: any | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  login: (token: string) => void;
  logout: () => void;
  refetchUser: () => void;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  isLoading: true,
  isAuthenticated: false,
  login: () => {},
  logout: () => {},
  refetchUser: () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [token, setToken] = useState<string | null>(localStorage.getItem("transactahome_token"));

  const { data: user, isLoading, refetch } = useGetMe({
    query: {
      enabled: !!token,
      retry: false,
    }
  } as any);

  // Only fires when another tab changes localStorage — same-tab changes go through login()
  useEffect(() => {
    const handleStorageChange = () => {
      const newToken = localStorage.getItem("transactahome_token");
      setToken(newToken);
    };
    window.addEventListener("storage", handleStorageChange);
    return () => window.removeEventListener("storage", handleStorageChange);
  }, []);

  // Re-hydrate if token is present but query hasn't fired (e.g. after token added cross-tab)
  useEffect(() => {
    if (token && !user && !isLoading) {
      refetch();
    }
  }, [token, user, isLoading, refetch]);

  /**
   * Call this after a successful login API response.
   * Sets localStorage AND the React token state atomically so guards
   * evaluate correctly without waiting for a storage event.
   */
  const login = (newToken: string) => {
    localStorage.setItem("transactahome_token", newToken);
    setToken(newToken);
  };

  const logout = () => {
    localStorage.removeItem("transactahome_token");
    setToken(null);
    window.location.href = "/";
  };

  return (
    <AuthContext.Provider
      value={{
        user: token ? user ?? null : null,
        // While the token exists and the /me query is in-flight, stay loading
        isLoading: token ? isLoading : false,
        // isAuthenticated follows from whether we have real user data AND a token
        isAuthenticated: !!token && !!user,
        login,
        logout,
        refetchUser: refetch,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
