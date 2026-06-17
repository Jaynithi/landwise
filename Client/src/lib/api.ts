// Backend origin.
//   - Development (vite dev server): use the localhost FastAPI.
//   - Production build (npm run build): use the HTTPS EC2 backend.
// Determined at build time from Vite's MODE — no env file needed.
export const API_BASE_URL = import.meta.env.DEV
    ? "http://localhost:8000"
    : "https://13.201.0.127.nip.io";

export const getFileUrl = (path: string | null | undefined) => {
    if (!path) return "";
    if (path.startsWith("http")) return path;

    // If the path starts with inputs/ or outputs/, we should map them to the correct static mounts
    if (path.startsWith("outputs/")) {
        return `${API_BASE_URL}/files/${path.replace("outputs/", "")}`;
    }
    if (path.startsWith("inputs/")) {
        return `${API_BASE_URL}/input-files/${path.replace("inputs/", "")}`;
    }

    // Default to assuming it's an output file if no prefix
    return `${API_BASE_URL}/files/${path}`;
};
