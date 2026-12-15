// CÓDIGO PRINCIPAL — corre en el sandbox de Figma.
// Único sitio con acceso a `figma.*`. No tiene DOM ni red.

figma.showUI(__html__, { width: 320, height: 220 })

// Camino 2: la UI nos manda un mensaje (UI → principal).
figma.ui.onmessage = (msg: { type: string }) => {
  if (msg.type === 'ping') {
    // Camino 3: respondemos a la UI (principal → UI).
    figma.ui.postMessage({
      type: 'pong',
      fileName: figma.root.name,
      selectionCount: figma.currentPage.selection.length,
    })
  }
}
