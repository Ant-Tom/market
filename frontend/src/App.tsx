import { Toaster } from "react-hot-toast";
import { WalletProvider } from "./wallet/WalletProvider";
import { Layout } from "./components/Layout";
import { Dashboard } from "./pages/Dashboard";

export default function App() {
  return (
    <WalletProvider>
      <Layout>
        <Dashboard />
      </Layout>
      <Toaster
        position="bottom-right"
        toastOptions={{
          style: {
            background: "#1f2937",
            color: "#f9fafb",
            border: "1px solid #374151",
            borderRadius: "0.75rem",
            fontSize: "0.875rem",
          },
        }}
      />
    </WalletProvider>
  );
}
