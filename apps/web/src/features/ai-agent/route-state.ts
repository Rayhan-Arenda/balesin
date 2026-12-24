declare module '@tanstack/react-router' {
  interface HistoryState {
    /** Nama agent yang baru dihapus (kabar di daftar). */
    deletedAgent?: string;
    /** Agent baru saja dibuat (kabar di editor). */
    createdAgent?: boolean;
  }
}
export {};
