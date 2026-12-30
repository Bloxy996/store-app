import React from 'react';
import { createRoot } from 'react-dom/client';
import { ImageUtilityView } from '../src/features/imageutil/ImageUtilityView.jsx';
import '../src/styles/index.css';

function paperScan() {
  const canvas = document.createElement('canvas');
  canvas.width = 900;
  canvas.height = 640;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#d8d3c8';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < 7000; i++) {
    ctx.fillStyle = `rgba(80,70,55,${Math.random() * 0.055})`;
    ctx.fillRect(Math.random() * canvas.width, Math.random() * canvas.height, 1, 1);
  }
  ctx.fillStyle = '#f2eee3';
  ctx.fillRect(80, 55, 740, 530);
  ctx.fillStyle = '#33342f';
  ctx.font = 'bold 40px system-ui';
  ctx.fillText('Paper document scan', 140, 130);
  ctx.font = '26px system-ui';
  ['Select the useful part of a scan.', 'Draw attention to the important sentence.', 'Add a label, then save it as an image spark.', 'OCR can copy this text back out.'].forEach((line, i) => {
    ctx.fillText(line, 140, 205 + i * 72);
  });
  ctx.strokeStyle = '#77705f';
  ctx.lineWidth = 2;
  ctx.strokeRect(80, 55, 740, 530);
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(new File([blob], 'paper-scan.png', { type: 'image/png' })), 'image/png'));
}

const initialImage = await paperScan();
createRoot(document.getElementById('root')).render(
  <ImageUtilityView
    token={null}
    initialImage={initialImage}
    sparks={[{ category: 'Scans' }, { category: 'Scans/Receipts' }]}
    addSparkCapture={async () => window.alert('In the app this saves the edited image as an image spark.')}
    busy={false}
  />
);
