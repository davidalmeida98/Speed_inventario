/* ==========================================================================
   Speed+ (SpeedMais) — Gestão de Inventário de TI
   Folha de Estilos Principal & Regras de Impressão Executiva (PDF)
   ========================================================================== */

* {
  box-sizing: border-box;
}

body {
  font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
  background-color: #0F0F11;
  color: #F4F4F5;
  overflow-x: hidden;
}

/* Custom Dark Scrollbar */
::-webkit-scrollbar {
  width: 8px;
  height: 8px;
}

::-webkit-scrollbar-track {
  background: #141417;
}

::-webkit-scrollbar-thumb {
  background: #2E2E35;
  border-radius: 999px;
}

::-webkit-scrollbar-thumb:hover {
  background: #C83E3B;
}

/* ==================== PRINT / PDF RULES ==================== */
#printReportArea {
  display: none;
}

@media print {
  @page {
    size: A4 landscape;
    margin: 10mm;
  }

  html,
  body {
    background: #FFFFFF !important;
    color: #0F172A !important;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }

  #appShell,
  #toastContainer,
  #assetModal,
  #headsetModal,
  #noteEditModal,
  #deleteModal,
  #allocModal,
  #pdfOptionsModal,
  #supabaseConfigModal,
  #portfolioReadmeModal {
    display: none !important;
  }

  #printReportArea {
    display: block !important;
    width: 100% !important;
  }

  .pdf-page-break {
    page-break-before: always;
    break-before: page;
  }

  .pdf-avoid-break {
    page-break-inside: avoid;
    break-inside: avoid;
  }
}