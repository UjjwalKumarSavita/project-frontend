let imageFile;

// File Upload & Preview (ensure the preview <img> is fully loaded)
const fileInput = document.getElementById("fileInput");
const preview = document.getElementById("preview");
const sudokuDiv = document.getElementById("sudoku");

fileInput.addEventListener("change", function () {
  imageFile = this.files[0];
  preview.src = URL.createObjectURL(imageFile);
});

// Utility: wait for an <img> to be fully loaded
function waitForImage(img) {
  if (img.complete && img.naturalWidth) return Promise.resolve();
  return new Promise((res, rej) => {
    img.onload = () => res();
    img.onerror = rej;
  });
}

// Extract digits from Sudoku Image
async function extractDigits() {
  if (!imageFile) return alert("Please upload a Sudoku image!");

  await waitForImage(preview);

  // --- High-res canvas for better OCR ---
  const CANVAS_SIZE = 900;        // upscale helps OCR
  const GRID = 9;
  const CELL = CANVAS_SIZE / GRID; // 100

  // Draw resized image
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  canvas.width = CANVAS_SIZE;
  canvas.height = CANVAS_SIZE;
  ctx.drawImage(preview, 0, 0, CANVAS_SIZE, CANVAS_SIZE);

  // Simple grayscale + threshold (keep it light-on-dark friendly)
  const imgData = ctx.getImageData(0, 0, CANVAS_SIZE, CANVAS_SIZE);
  const data = imgData.data;
  for (let i = 0; i < data.length; i += 4) {
    const avg = (data[i] + data[i + 1] + data[i + 2]) / 3;
    const v = avg > 170 ? 255 : 0; // slightly higher threshold
    data[i] = data[i + 1] = data[i + 2] = v;
    // keep alpha
  }
  ctx.putImageData(imgData, 0, 0);

  // Prepare UI grid
  sudokuDiv.innerHTML = "";

  // Create 81 inputs up front so we can fill them as OCR finishes
  const inputs = [];
  for (let i = 0; i < GRID * GRID; i++) {
    const input = document.createElement("input");
    input.maxLength = 1;
    input.pattern = "[0-9]";
    sudokuDiv.appendChild(input);
    inputs.push(input);
  }

  // Helper to OCR a single cell canvas
  async function ocrCell(cellCanvas) {
    const result = await Tesseract.recognize(cellCanvas, "eng", {
      // Force single character and digits only:
      tessedit_char_whitelist: "0123456789",
      // PSM 10 = treat the image as a single character
      // In tesseract.js v5 you can pass psm directly
      psm: 10,
      // Small extra nudge toward numeric classification
      classify_bln_numeric_mode: 1
    });

    // Sanitize: keep only the first digit (if any)
    const onlyDigits = (result.data.text || "").replace(/\D+/g, "");
    return onlyDigits.length ? onlyDigits[0] : "";
  }

  // Batch OCR (parallel in small chunks for responsiveness)
  const tasks = [];
  const BORDER_INSET = Math.floor(CELL * 0.12); // ignore ~12% border to avoid grid lines

  let idx = 0;
  for (let r = 0; r < GRID; r++) {
    for (let c = 0; c < GRID; c++) {
      const sx = c * CELL + BORDER_INSET;
      const sy = r * CELL + BORDER_INSET;
      const sw = CELL - 2 * BORDER_INSET;
      const sh = CELL - 2 * BORDER_INSET;

      const cellCanvas = document.createElement("canvas");
      const cellCtx = cellCanvas.getContext("2d");
      cellCanvas.width = sw;
      cellCanvas.height = sh;

      // draw the *inner* region of the cell (keeps grid lines out)
      cellCtx.drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);

      // Queue OCR
      const myIndex = idx++;
      tasks.push(
        ocrCell(cellCanvas).then((digit) => {
          inputs[myIndex].value = digit;
        })
      );
    }
  }

  // Run in waves of ~12 to keep UI snappy
  const chunkSize = 12;
  for (let i = 0; i < tasks.length; i += chunkSize) {
    // eslint-disable-next-line no-await-in-loop
    await Promise.all(tasks.slice(i, i + chunkSize));
  }

  // Done
  console.log("OCR filled inputs.");
}

// Build board from current inputs (so manual edits are respected)
function readBoardFromInputs() {
  const values = Array.from(document.querySelectorAll("#sudoku input")).map(
    (el) => {
      const v = el.value.trim();
      return /^[1-9]$/.test(v) ? parseInt(v, 10) : 0;
    }
  );
  const board = [];
  for (let i = 0; i < 9; i++) {
    board.push(values.slice(i * 9, (i + 1) * 9));
  }
  return board;
}

// Sudoku Solver (Backtracking)
function solveSudoku() {
  const inputs = document.querySelectorAll("#sudoku input");
  if (inputs.length !== 81) return alert("Please extract Sudoku first!");

  const board = readBoardFromInputs();

  if (!isValidSoFar(board)) {
    alert("The current grid has a conflict (row/column/box). Fix it first.");
    return;
  }

  if (solve(board)) {
    renderBoard(board);
  } else {
    alert("No solution found!");
  }
}

function solve(board) {
  for (let row = 0; row < 9; row++) {
    for (let col = 0; col < 9; col++) {
      if (board[row][col] === 0) {
        for (let num = 1; num <= 9; num++) {
          if (isSafe(board, row, col, num)) {
            board[row][col] = num;
            if (solve(board)) return true;
            board[row][col] = 0;
          }
        }
        return false;
      }
    }
  }
  return true;
}

function isSafe(board, row, col, num) {
  for (let x = 0; x < 9; x++) {
    if (board[row][x] === num || board[x][col] === num) return false;
  }
  const startRow = row - (row % 3);
  const startCol = col - (col % 3);
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      if (board[i + startRow][j + startCol] === num) return false;
    }
  }
  return true;
}

// Quick validator so we don't try to solve an illegal grid
function isValidSoFar(board) {
  const seenR = Array.from({ length: 9 }, () => new Set());
  const seenC = Array.from({ length: 9 }, () => new Set());
  const seenB = Array.from({ length: 9 }, () => new Set());
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      const v = board[r][c];
      if (!v) continue;
      const b = Math.floor(r / 3) * 3 + Math.floor(c / 3);
      if (seenR[r].has(v) || seenC[c].has(v) || seenB[b].has(v)) return false;
      seenR[r].add(v); seenC[c].add(v); seenB[b].add(v);
    }
  }
  return true;
}

// Render solved board back to UI
function renderBoard(board) {
  const inputs = document.querySelectorAll("#sudoku input");
  let index = 0;
  for (let row = 0; row < 9; row++) {
    for (let col = 0; col < 9; col++) {
      inputs[index].value = board[row][col];
      index++;
    }
  }
}
