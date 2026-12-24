import { useState, useCallback, useEffect, useMemo } from 'react';
import { useDropzone } from 'react-dropzone';
import {
  Box, Button, Typography, TextField, MenuItem, Alert, CircularProgress, Paper, Grid,
  Table, TableBody, TableCell, TableHead, TableRow, Chip,
} from '@mui/material';
import { fileToBase64 } from '../utils/receiptParser';
import { parseStockTradeImage, calcProfit } from '../utils/stockParser';
import { normalizeParsedTrade, saveStockTrades } from '../utils/stockTradeSave';
import { useAuth } from '../hooks/useAuth';
import { useLang } from '../i18n/langContext';

const TRADE_TYPES = [
  { value: 'buy', label: '매수', labelEn: 'Buy' },
  { value: 'sell', label: '매도', labelEn: 'Sell' },
];
const MARKET_TYPES = [
  { value: 'domestic', label: '국내', labelEn: 'Domestic' },
  { value: 'overseas', label: '해외', labelEn: 'Overseas' },
];

function previewProfit(sell, allTrades) {
  const norm = normalizeParsedTrade(sell);
  if (norm.trade_type !== 'sell') return null;
  const buy = allTrades
    .map(normalizeParsedTrade)
    .find((t) => t.trade_type === 'buy' && t.market_type === norm.market_type
      && ((norm.ticker && t.ticker === norm.ticker) || (norm.stock_name && t.stock_name === norm.stock_name)));
  if (!buy) return null;
  return calcProfit(norm, buy);
}

/**
 * HTS/MTS 체결 캡처 → AI 파싱 → stock_trades 저장
 * @param {(result: { saved: object[], dates: string[] }) => void} [onSaved]
 */
export default function StockUploader({ onSaved }) {
  const { user } = useAuth();
  const { lang, t } = useLang();
  const [step, setStep] = useState('idle');
  const [preview, setPreview] = useState(null);
  const [trades, setTrades] = useState([]);
  const [modelName, setModelName] = useState('');
  const [error, setError] = useState(null);
  const [saveSummary, setSaveSummary] = useState(null);

  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);

  const onDrop = useCallback(async (files) => {
    const file = files[0];
    if (!file) return;

    setStep('uploading');
    setError(null);
    setSaveSummary(null);
    if (preview) URL.revokeObjectURL(preview);
    setPreview(URL.createObjectURL(file));

    try {
      const base64 = await fileToBase64(file);
      const { trades: parsed, _model } = await parseStockTradeImage(base64, file.type || 'image/jpeg');
      if (!parsed.length) throw new Error(t('체결 내역을 찾지 못했습니다.', 'No trades found in the image.'));
      setTrades(parsed);
      setModelName(_model || '');
      setStep('reviewing');
    } catch (e) {
      setError(t(`분석 실패: ${e.message}`, `Analysis failed: ${e.message}`));
      setStep('idle');
    }
  }, [preview, t]);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: { 'image/*': [] },
    maxFiles: 1,
  });

  const updateTrade = (index, field, value) => {
    setTrades((prev) => prev.map((row, i) => (i === index ? { ...row, [field]: value } : row)));
  };

  const profitHints = useMemo(
    () => trades.map((t) => previewProfit(t, trades)),
    [trades],
  );

  const handleSave = async () => {
    if (!user?.id) {
      setError(t('로그인이 필요합니다.', 'Please log in.'));
      return;
    }
    setStep('saving');
    setError(null);
    try {
      const rawText = JSON.stringify({ trades, model: modelName });
      const { saved, dates } = await saveStockTrades(user.id, trades, rawText);
      const profitRows = saved.filter((r) => r.trade_type === 'sell' && r.profit_krw != null);
      setSaveSummary({ count: saved.length, profitRows: profitRows.length, dates });
      setStep('done');
      onSaved?.({ saved, dates });
    } catch (e) {
      setError(t(`저장 실패: ${e.message}`, `Save failed: ${e.message}`));
      setStep('reviewing');
    }
  };

  const reset = () => {
    if (preview) URL.revokeObjectURL(preview);
    setPreview(null);
    setTrades([]);
    setModelName('');
    setSaveSummary(null);
    setError(null);
    setStep('idle');
  };

  if (step === 'done' && saveSummary) {
    return (
      <Box sx={{ textAlign: 'center', py: 4 }}>
        <Typography gutterBottom>
          {t(
            `${saveSummary.count}건 저장 완료${saveSummary.profitRows > 0 ? ` (실현손익 ${saveSummary.profitRows}건)` : ''}`,
            `${saveSummary.count} trade${saveSummary.count === 1 ? '' : 's'} saved${saveSummary.profitRows > 0 ? ` (${saveSummary.profitRows} realized P&L)` : ''}`,
          )}
        </Typography>
        <Button variant="outlined" onClick={reset} sx={{ mt: 2 }}>
          {t('다른 체결 추가', 'Add more trades')}
        </Button>
      </Box>
    );
  }

  return (
    <Box>
      {step === 'idle' && (
        <Paper
          {...getRootProps()}
          variant="outlined"
          sx={{
            p: 4,
            textAlign: 'center',
            cursor: 'pointer',
            borderStyle: 'dashed',
            bgcolor: isDragActive ? 'action.hover' : 'background.paper',
          }}
        >
          <input {...getInputProps()} />
          <Typography>{t('HTS·MTS·체결 문자 캡처를 드래그하거나 클릭해서 업로드', 'Drag or click to upload an HTS/MTS trade screenshot or trade message')}</Typography>
          <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
            {t('JPG, PNG, HEIC 지원', 'Supports JPG, PNG, HEIC')}
          </Typography>
        </Paper>
      )}

      {step === 'uploading' && (
        <Box sx={{ textAlign: 'center', py: 4 }}>
          <CircularProgress size={28} sx={{ mb: 2 }} />
          <Typography>{t('AI가 체결 내역 분석 중...', 'AI is analyzing the trades...')}</Typography>
          {preview && (
            <Box component="img" src={preview} alt="preview" sx={{ maxWidth: 200, mt: 2, borderRadius: 2 }} />
          )}
        </Box>
      )}

      {step === 'reviewing' && trades.length > 0 && (
        <Grid container spacing={2}>
          <Grid size={{ xs: 12, md: 5 }}>
            {preview && (
              <Box component="img" src={preview} alt={t('체결', 'Trades')} sx={{ width: '100%', borderRadius: 2 }} />
            )}
          </Grid>
          <Grid size={{ xs: 12, md: 7 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
              <Typography variant="h6">{t(`체결 ${trades.length}건 확인`, `Review ${trades.length} trade${trades.length === 1 ? '' : 's'}`)}</Typography>
              {modelName && <Chip label={modelName} size="small" variant="outlined" />}
            </Box>
            <Box sx={{ overflowX: 'auto', mb: 2 }}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>{t('날짜', 'Date')}</TableCell>
                    <TableCell>{t('구분', 'Type')}</TableCell>
                    <TableCell>{t('시장', 'Market')}</TableCell>
                    <TableCell>{t('종목', 'Stock')}</TableCell>
                    <TableCell align="right">{t('수량', 'Qty')}</TableCell>
                    <TableCell align="right">{t('가격', 'Price')}</TableCell>
                    <TableCell align="right">{t('손익(예상)', 'P&L (est.)')}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {trades.map((row, i) => (
                    <TableRow key={`trade-${i}`}>
                      <TableCell sx={{ minWidth: 120 }}>
                        <TextField
                          size="small"
                          type="date"
                          value={String(row.trade_date || '').slice(0, 10)}
                          onChange={(e) => updateTrade(i, 'trade_date', e.target.value)}
                          InputLabelProps={{ shrink: true }}
                        />
                      </TableCell>
                      <TableCell sx={{ minWidth: 72 }}>
                        <TextField
                          select
                          size="small"
                          value={row.trade_type === 'sell' ? 'sell' : 'buy'}
                          onChange={(e) => updateTrade(i, 'trade_type', e.target.value)}
                        >
                          {TRADE_TYPES.map((o) => (
                            <MenuItem key={o.value} value={o.value}>{lang === 'en' ? o.labelEn : o.label}</MenuItem>
                          ))}
                        </TextField>
                      </TableCell>
                      <TableCell sx={{ minWidth: 72 }}>
                        <TextField
                          select
                          size="small"
                          value={String(row.market_type || '').includes('overseas') ? 'overseas' : 'domestic'}
                          onChange={(e) => updateTrade(i, 'market_type', e.target.value)}
                        >
                          {MARKET_TYPES.map((o) => (
                            <MenuItem key={o.value} value={o.value}>{lang === 'en' ? o.labelEn : o.label}</MenuItem>
                          ))}
                        </TextField>
                      </TableCell>
                      <TableCell sx={{ minWidth: 100 }}>
                        <TextField
                          size="small"
                          placeholder={t('종목명', 'Stock name')}
                          value={row.stock_name || ''}
                          onChange={(e) => updateTrade(i, 'stock_name', e.target.value)}
                        />
                      </TableCell>
                      <TableCell align="right" sx={{ minWidth: 64 }}>
                        <TextField
                          size="small"
                          type="number"
                          value={row.quantity ?? ''}
                          onChange={(e) => updateTrade(i, 'quantity', Number(e.target.value))}
                        />
                      </TableCell>
                      <TableCell align="right" sx={{ minWidth: 80 }}>
                        <TextField
                          size="small"
                          type="number"
                          value={row.price ?? ''}
                          onChange={(e) => updateTrade(i, 'price', Number(e.target.value))}
                        />
                      </TableCell>
                      <TableCell align="right">
                        {profitHints[i] != null ? (
                          <Typography
                            variant="caption"
                            color={profitHints[i] >= 0 ? 'success.main' : 'error.main'}
                            fontWeight={600}
                          >
                            {profitHints[i] >= 0 ? '+' : ''}{Number(profitHints[i]).toLocaleString()}
                          </Typography>
                        ) : (
                          <Typography variant="caption" color="text.secondary">-</Typography>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Box>
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 2 }}>
              {t(
                '매도 손익은 같은 이미지의 매수 또는 DB에 저장된 최근 매수와 매칭해 계산합니다.',
                'Sell P&L is calculated by matching buys in the same image or the most recent buys saved in the database.',
              )}
            </Typography>
            <Button fullWidth variant="contained" onClick={handleSave}>
              {t(`${trades.length}건 저장`, `Save ${trades.length} trade${trades.length === 1 ? '' : 's'}`)}
            </Button>
          </Grid>
        </Grid>
      )}

      {step === 'saving' && (
        <Box sx={{ textAlign: 'center', py: 4 }}>
          <CircularProgress size={28} />
          <Typography sx={{ mt: 2 }}>{t('저장 중...', 'Saving...')}</Typography>
        </Box>
      )}

      {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
    </Box>
  );
}
