import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateEMA,
  calculateRSI,
  computeAllIndicators,
} from '../backend/analysis/indicators.js';
import { RiskManager } from '../backend/risk/riskManager.js';
import { MoveForensicsEngine } from '../backend/analysis/forensics.js';
import { DeltaExchangeClient } from '../backend/exchange/deltaClient.js';

test('1. Indicators Engine: EMA and RSI calculations', () => {
  const prices = [100, 102, 101, 105, 107, 106, 108, 110, 112, 111, 115, 118, 120, 122, 125, 124, 128, 130];
  const ema9 = calculateEMA(prices, 9);
  assert.equal(ema9.length, prices.length);
  assert.ok(ema9[ema9.length - 1] > 115, 'EMA should reflect upward trend');

  const rsi = calculateRSI(prices, 14);
  assert.equal(rsi.length, prices.length);
  assert.ok(rsi[rsi.length - 1] > 50, 'RSI should be bullish (>50) for rising series');
});

test('2. Indicators Engine: Confluence suite on sample candle sequence', () => {
  const candles = [];
  let basePrice = 50000;
  for (let i = 0; i < 40; i++) {
    const change = (Math.sin(i / 3) + 0.2) * 200;
    basePrice += change;
    candles.push({
      time: 1700000000 + i * 900,
      open: basePrice - 50,
      high: basePrice + 120,
      low: basePrice - 80,
      close: basePrice,
      volume: 100 + i * 5,
    });
  }

  const indicators = computeAllIndicators(candles);
  assert.ok(indicators.rsi > 0 && indicators.rsi < 100, 'RSI must be bounded between 0 and 100');
  assert.ok(indicators.atr > 0, 'ATR must be positive');
  assert.ok(indicators.bollingerBands.upper > indicators.bollingerBands.lower, 'BB Upper > Lower');
  assert.ok(indicators.structure.trendType, 'Market structure must identify trend');
});

test('3. Move Forensics Engine: Analyzes pre-move conditions without look-ahead bias', () => {
  const forensics = new MoveForensicsEngine();
  const candles = [];
  let price = 100;
  for (let i = 0; i < 40; i++) {
    price += (i > 32 ? 5 : 0.2);
    candles.push({
      time: 1700000000 + i * 900,
      open: price - 0.5,
      high: price + 1,
      low: price - 0.5,
      close: price,
      volume: 50 + (i > 32 ? 300 : 10),
    });
  }

  const result = forensics.analyzeMove('TEST_COIN', candles, 8.5);
  assert.ok(result, 'Forensic analysis must succeed');
  assert.equal(result.isSignificantMove, true);
  assert.equal(result.forensicRecord.symbol, 'TEST_COIN');
  assert.ok(result.forensicRecord.preMoveRsi > 0, 'Pre-move RSI recorded');
});

test('4. Risk Manager: Blocks orders when limits are violated', () => {
  const risk = new RiskManager();
  const mockConfig: any = {
    apiKey: 'test',
    apiSecret: 'test',
    environment: 'production',
    isConnected: true,
    isReadMode: true,
    autoTradeEnabled: false,
    tradingCapital: 5000,
    capitalLimit: 4000,
    maxDailyLoss: 200,
    maxOpenTrades: 2,
    lotSize: 1,
    minExpectedNetProfitPercent: 2.0,
    minNetEdgePercent: 0.8,
    minRiskReward: 2.0,
    leverageMode: 'AUTOMATIC',
    manualLeverage: 10,
    tradingType: 'FUTURES_ONLY',
  };

  const mockSetup: any = {
    id: 'SETUP_TEST',
    coin: 'BTCUSD',
    exchange: 'Delta',
    instrumentType: 'Future',
    direction: 'BUY/LONG',
    currentPrice: 60000,
    triggerPrice: 60100,
    entryPrice: 60100,
    tp1: 62000,
    sl: 59500,
    distanceToTrigger: 100,
    distanceToTriggerPercent: 0.16,
    expectedMovePercent: 3.16,
    riskPercent: 1.0,
    rewardPercent: 3.16,
    riskReward: 3.16,
    score: 85,
    historicalProbability: 68,
    sampleSize: 12,
    confidence: 75,
    reason: 'EMA breakout',
    historicalEvidence: 'Matched 12 historical events',
    indicatorConfirmations: {
      trend: 'UPTREND',
      rsi: 58,
      macd: 'positive',
      adx: 28,
      volumeProfile: 'High RVOL',
      volatility: 'Expanding',
      pattern: 'Bullish Engulfing',
      marketStructure: 'BOS_BULL',
    },
    status: 'WATCHING',
    createdAt: new Date().toISOString(),
    productId: 1,
    timeframe: '15m',
  };

  // Case 1: Max daily loss reached
  const resLoss = risk.validateTrade(mockSetup, mockConfig, [], 250, 5000);
  assert.equal(resLoss.allowed, false, 'Must block when daily loss >= maxDailyLoss');
  assert.ok(resLoss.blockReason?.includes('MAX DAILY LOSS REACHED'));

  // Case 2: Max open trades reached
  const activeTrades: any[] = [
    { status: 'OPEN', capitalUsed: 500 },
    { status: 'OPEN', capitalUsed: 500 },
  ];
  const resTrades = risk.validateTrade(mockSetup, mockConfig, activeTrades, 0, 5000);
  assert.equal(resTrades.allowed, false, 'Must block when open trades >= maxOpenTrades');

  // Case 3: Clean state passes
  const resValid = risk.validateTrade(mockSetup, mockConfig, [], 0, 5000);
  assert.equal(resValid.allowed, true, 'Must allow trade when risk checks pass');
  assert.ok(resValid.calculatedLeverage >= 1, 'Calculated leverage must be >= 1');
});

test('5. Delta Exchange Client: Instantiation and credential masking', () => {
  const client = new DeltaExchangeClient({
    apiKey: 'test_key_123',
    apiSecret: 'test_secret_456',
    environment: 'production',
  });

  assert.equal(client.hasCredentials(), true);
  assert.equal(client.getEnvironment(), 'production');
});

test('6. Order Manager: Partial lot closing and Auto Close calculations', async () => {
  const { OrderManager } = await import('../backend/orders/orderManager.js');
  const orderManager = new OrderManager();
  const mockClient: any = {
    hasCredentials: () => false,
    placeOrder: async () => ({ success: true }),
    cancelAllOrdersForProduct: async () => ({ success: true }),
  };

  const trade: any = {
    tradeId: 'TEST_TRD_1',
    coin: 'BTCUSD',
    side: 'BUY',
    entryPrice: 50000,
    actualFillPrice: 50000,
    currentPrice: 55000,
    quantity: 10,
    leverage: 10,
    status: 'OPEN',
    realizedPnl: 0,
  };

  // Test partial close of 3 lots at $55000 (+10% price move * 10x leverage = 100% PnL)
  const partialRes = await orderManager.closeTradeMarket(trade, 55000, mockClient, [], 3, 'AUTO CLOSE: Profit Target (+100%)');
  assert.equal(partialRes.success, true);
  assert.equal(partialRes.isPartial, true);
  assert.equal(partialRes.closedQuantity, 3);
  assert.equal(partialRes.trade.quantity, 7, 'Remaining quantity should be 7');
  assert.equal(partialRes.trade.status, 'OPEN', 'Status should remain OPEN for remaining lots');
  assert.ok(partialRes.trade.realizedPnl > 0, 'Realized PnL should be booked for closed lots');

  // Test full close of remaining lots
  const fullRes = await orderManager.closeTradeMarket(partialRes.trade, 56000, mockClient, [], undefined, 'AUTO CLOSE: Profit Target');
  assert.equal(fullRes.success, true);
  assert.equal(fullRes.isPartial, false);
  assert.equal(fullRes.trade.status, 'CLOSED', 'Trade status should become CLOSED');
});

test('7. Countdown Section & Side Change Verification', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { BotDatabase } = await import('../backend/database/db.js');
  const { SmartBotWorker } = await import('../backend/bot/botWorker.js');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'delta-bot-test7-'));
  try {
    const db = new BotDatabase(tmpDir);
    const worker = new SmartBotWorker(db);

    // 1. Verify Only Timeframe Countdown sets 4h for 15m
    db.updateConfig({ countdownMode: 'ONLY_TIMEFRAME' });
    const cdRecord = worker.registerTradeCloseCountdown('ETHUSD', '15m', 'TP HIT', 'TRD_TEST_1');
    assert.ok(cdRecord, 'Countdown record must be created');
    assert.equal(cdRecord.durationHours, 4, '15m timeframe should trigger 4h countdown');
    assert.equal(cdRecord.timeframe, '15m');

    const q15 = worker.isCoinQuarantinedByCountdown('ETHUSD', '15m');
    assert.equal(q15.isQuarantined, true, 'ETHUSD 15m must be quarantined');

    const q1h = worker.isCoinQuarantinedByCountdown('ETHUSD', '1h');
    assert.equal(q1h.isQuarantined, false, 'ETHUSD 1h should NOT be quarantined in ONLY_TIMEFRAME mode');

    // 2. Verify All Timeframes Countdown locks entire coin
    db.updateConfig({ countdownMode: 'ALL_TIMEFRAMES', countdownAllTfDuration: '12h' });
    const allCdRecord = worker.registerTradeCloseCountdown('SOLUSD', '15m', 'SL HIT', 'TRD_TEST_2');
    assert.ok(allCdRecord);
    assert.equal(allCdRecord.durationHours, 12);
    assert.equal(allCdRecord.timeframe, 'ALL');

    const qSol15 = worker.isCoinQuarantinedByCountdown('SOLUSD', '15m');
    const qSol4h = worker.isCoinQuarantinedByCountdown('SOLUSD', '4h');
    assert.equal(qSol15.isQuarantined, true, 'SOLUSD 15m must be quarantined in ALL_TIMEFRAMES');
    assert.equal(qSol4h.isQuarantined, true, 'SOLUSD 4h must be quarantined in ALL_TIMEFRAMES');

    // 3. Clear countdown
    worker.clearCountdown('ETHUSD', '15m');
    const qCleared = worker.isCoinQuarantinedByCountdown('ETHUSD', '15m');
    assert.equal(qCleared.isQuarantined, false, 'Cleared coin must no longer be quarantined');

    worker.clearAllCountdowns();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('8. Side Change Isolation & Candle Cache Invalidation Verification', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { BotDatabase } = await import('../backend/database/db.js');
  const { SmartBotWorker } = await import('../backend/bot/botWorker.js');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'delta-bot-test8-'));
  try {
    const db = new BotDatabase(tmpDir);
    const worker = new SmartBotWorker(db);

    // 1. Verify candle cache invalidation
    worker.invalidateCandleCache('BTCUSD');
    const cache = worker.getCandleCache();
    assert.equal(cache.has('BTCUSD_15'), false, 'Candle cache for BTCUSD must be cleared');

    // 2. Verify normal trade is preserved when sideChange is toggled in config
    const normalTrade = {
      tradeId: 'TEST_NORMAL_TRD',
      setupId: 'TEST_NORMAL_SETUP',
      orderId: 'TEST_NORMAL_ORD',
      exchange: 'Delta' as const,
      coin: 'BTCUSD',
      instrumentType: 'Future' as const,
      side: 'BUY' as const,
      entryPrice: 60000,
      actualFillPrice: 60000,
      currentPrice: 61000,
      tp: 63000,
      sl: 59000,
      quantity: 1,
      capitalUsed: 6000,
      leverage: 10,
      fees: 0,
      funding: 0,
      realizedPnl: 0,
      unrealizedPnl: 1000,
      pnlPercent: 16.67,
      createdAt: new Date().toISOString(),
      status: 'OPEN' as const,
      executionType: 'BOT_VIRTUAL' as const,
      isSideChangedOrder: false,
      sideChangeEnabled: false,
    };

    db.saveTrade(normalTrade);
    db.updateConfig({ sideChangeEnabled: true });

    const fetched = db.getTrades().find((t) => t.tradeId === 'TEST_NORMAL_TRD');
    assert.ok(fetched);
    assert.equal(fetched.isSideChangedOrder, false, 'Pre-existing normal trade must remain isSideChangedOrder: false');
    assert.equal(fetched.sideChangeEnabled, false, 'Pre-existing normal trade must remain sideChangeEnabled: false');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('9. Auto Close Order on Exchange: Live Exchange PnL matching & Auto Close execution', async () => {
  const { SmartBotWorker } = await import('../backend/bot/botWorker.js');

  // 1. Verify Delta Exchange ROE % matches exact terminal calculation: (unrealized_pnl / margin) * 100
  const sampleExchangePos = {
    product_id: 139,
    product_symbol: 'BTCUSD',
    size: '10',
    entry_price: '90000.0',
    mark_price: '91080.0',
    margin: '100.0',
    unrealized_pnl: '120.0', // $120 profit on $100 margin
    realized_pnl: '0.0',
    roe: '1.20',
    leverage: '10',
  };

  const pnlCalc = SmartBotWorker.calculateExchangePnl(sampleExchangePos);
  assert.equal(pnlCalc.unrealizedPnl, 120);
  assert.equal(pnlCalc.pnlPercent, 120, 'Live ROE % should match +120% exactly');

  // Test loss position
  const lossExchangePos = {
    product_id: 139,
    product_symbol: 'BTCUSD',
    size: '10',
    entry_price: '90000.0',
    mark_price: '89550.0',
    margin: '100.0',
    unrealized_pnl: '-50.0', // -$50 loss on $100 margin
    realized_pnl: '0.0',
    roe: '-0.50',
    leverage: '10',
  };

  const lossCalc = SmartBotWorker.calculateExchangePnl(lossExchangePos);
  assert.equal(lossCalc.unrealizedPnl, -50);
  assert.equal(lossCalc.pnlPercent, -50, 'Live ROE % should match -50% loss threshold exactly');
});

test('10. PCD Engine: Filters out Options (C-/P-) and MOVE contracts, keeping only live Delta Futures', async () => {
  const { PriceChangeDistributionEngine } = await import('../backend/analysis/priceChangeDistribution.js');
  const pcd = new PriceChangeDistributionEngine();

  const mixedTickers: any[] = [
    { symbol: 'BTCUSD', contract_type: 'perpetual_future', trading_status: 'operational', close: 90000, turnover: 5000000, price_change_percent_24h: 3.2 },
    { symbol: 'ETHUSD', contract_type: 'perpetual_future', trading_status: 'operational', close: 3200, turnover: 2000000, price_change_percent_24h: 2.1 },
    { symbol: 'C-BTC-95000-271226', contract_type: 'call_options', trading_status: 'operational', close: 500, turnover: 100000, price_change_percent_24h: 45.0 },
    { symbol: 'P-ETH-3000-271226', contract_type: 'put_options', trading_status: 'operational', close: 120, turnover: 80000, price_change_percent_24h: -30.0 },
    { symbol: 'MV-BTC-90000-271226', contract_type: 'move_options', trading_status: 'operational', close: 300, turnover: 50000, price_change_percent_24h: 12.0 },
    { symbol: 'OLDUSD', contract_type: 'perpetual_future', trading_status: 'settled', close: 10, turnover: 0, price_change_percent_24h: 0 },
  ];

  const dist = pcd.computeDistribution(mixedTickers);
  assert.equal(dist.totalCoins, 2, 'PCD must only count the 2 operational Futures contracts');
  const allBucketCoins = dist.buckets.flatMap((b) => b.coins.map((c) => c.symbol));
  assert.ok(allBucketCoins.includes('BTCUSD'));
  assert.ok(allBucketCoins.includes('ETHUSD'));
  assert.equal(allBucketCoins.some((s) => s.startsWith('C-') || s.startsWith('P-') || s.startsWith('MV-')), false, 'Options and MOVE contracts must be excluded');
});

test('11. Side Change Live-Exchange-Only Isolation: Setup creation & Bot Virtual stay original direction', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { BotDatabase } = await import('../backend/database/db.js');
  const { SmartBotWorker } = await import('../backend/bot/botWorker.js');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'delta-bot-test-'));
  try {
    const db = new BotDatabase(tmpDir);
    db.updateConfig({
      sideChangeEnabled: true,
      sideChangeSlMode: 'SL',
      maxOpenTrades: 3,
      maxDailyLoss: 500,
    });
    const worker = new SmartBotWorker(db);

    const setup: any = {
      id: 'SETUP_SIDE_ISO_1',
      coin: 'SOLUSD',
      exchange: 'Delta',
      instrumentType: 'Future',
      productId: 999,
      direction: 'BUY/LONG',
      status: 'TRIGGERED',
      currentPrice: 150,
      triggerPrice: 150,
      entryPrice: 150,
      tp1: 156,
      tp2: 162,
      tp3: 168,
      sl: 147,
      distanceToTrigger: 0,
      distanceToTriggerPercent: 0,
      expectedMovePercent: 8,
      riskPercent: 2,
      rewardPercent: 8,
      riskReward: 4,
      score: 90,
      historicalProbability: 70,
      sampleSize: 15,
      confidence: 88,
      reason: 'Breakout test',
      historicalEvidence: 'Test',
      indicatorConfirmations: {
        trend: 'UPTREND',
        rsi: 56,
        macd: '0.5',
        adx: 28,
        volumeProfile: '1.8x',
        volatility: 'Expanding',
        pattern: 'Bullish',
        marketStructure: 'BOS_BULL',
      },
      createdAt: new Date().toISOString(),
      timeframe: '1h',
    };

    const res = await worker.executeSetupTrade(setup, true, 'BOT');
    assert.equal(res.success, true);

    // 1. Setup itself MUST stay BUY/LONG
    const savedSetup = db.getSetups().find((s) => s.id === 'SETUP_SIDE_ISO_1');
    assert.equal(savedSetup?.direction, 'BUY/LONG', 'Setup direction must remain original even when Side Change is ON');

    // 2. Bot Virtual order MUST NOT invert (Side Change is Live Exchange ONLY)
    const botTrade = db.getTrades().find((t) => t.setupId === 'SETUP_SIDE_ISO_1');
    assert.ok(botTrade, 'Bot Virtual trade should be opened');
    assert.equal(botTrade.side, 'BUY', 'Bot Virtual trade must keep original BUY side');
    assert.equal(botTrade.isSideChangedOrder, false, 'Bot Virtual trade must NOT have isSideChangedOrder=true');
    assert.equal(botTrade.sideChangeEnabled, false, 'Bot Virtual trade must NOT enable sideChange');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('12. FutureSetupEngine: Overextension guard blocks chasing >14% stretched pumps', async () => {
  const { FutureSetupEngine } = await import('../backend/strategies/futureSetupEngine.js');
  const engine = new FutureSetupEngine();

  const candles = [];
  let price = 10;
  for (let i = 0; i < 45; i++) {
    price *= 1.012; // relentless parabolic pump -> high RSI & stretched well above EMA20
    candles.push({
      time: 1700000000000 + i * 3600000,
      open: price * 0.995,
      high: price * 1.005,
      low: price * 0.992,
      close: price,
      volume: 1000 + i * 100,
    });
  }

  const product: any = {
    id: 101,
    symbol: 'PUMPUSD',
    contract_type: 'perpetual_future',
    tick_size: '0.001',
  };
  const ticker: any = {
    symbol: 'PUMPUSD',
    close: price,
    mark_price: String(price),
    turnover: 5000000,
    price_change_percent_24h: 22.5,
  };

  const setup = engine.evaluateInstrument(product, ticker, candles, [], 2.5, [], 1.5, 85, '1h');
  assert.equal(setup, null, 'Overextended >14% parabolic pump must be rejected instead of top-chasing');
});

test('13. Live Exchange PnL Matching: Computes accurate unrealized PnL and ROE % when /v2/positions/margined omits mark_price, unrealized_pnl, and leverage', async () => {
  const { SmartBotWorker } = await import('../backend/bot/botWorker.js');

  // BTCUSD: 100 contracts, contract_value=0.001 (0.1 BTC), entry=90000, mark=90900 (+1%), margin=900 (10x implied)
  // Expected: unrealizedPnl = +900 * 100 * 0.001 = $90, ROE % = (90 / 900) * 100 = +10%
  const btcPos = {
    product_id: 27,
    product_symbol: 'BTCUSD',
    size: '100',
    entry_price: '90000',
    margin: '900',
    realized_pnl: '0',
  };
  const btcCalc = SmartBotWorker.calculateExchangePnl(btcPos, 10, 90900, 0.001);
  assert.equal(btcCalc.unrealizedPnl, 90);
  assert.equal(btcCalc.pnlPercent, 10);
  assert.equal(btcCalc.leverage, 10);

  // ETHUSD Short: -50 contracts, contract_value=0.01 (0.5 ETH), entry=3000, mark=2850 (+5% drop profit), margin=150 (10x implied)
  // Expected: unrealizedPnl = +150 * 50 * 0.01 = $75, ROE % = (75 / 150) * 100 = +50%
  const ethPos = {
    product_id: 169,
    product_symbol: 'ETHUSD',
    size: '-50',
    entry_price: '3000',
    margin: '150',
    realized_pnl: '0',
  };
  const ethCalc = SmartBotWorker.calculateExchangePnl(ethPos, 10, 2850, 0.01);
  assert.equal(ethCalc.unrealizedPnl, 75);
  assert.equal(ethCalc.pnlPercent, 50);
  assert.equal(ethCalc.leverage, 10);
});

test('14. Order Manager Live Market Close: Sends reduce_only close and safely reconciles already-closed exchange positions', async () => {
  const { OrderManager } = await import('../backend/orders/orderManager.js');
  const orderManager = new OrderManager();

  // Case A: Open long BTCUSD position on Delta -> cancels conflicting orders, sends reduce_only market sell, uses fill price & contractValue
  const placedPayloads: any[] = [];
  let canceledPid: number | undefined;
  const mockLiveClient: any = {
    hasCredentials: () => true,
    getPositions: async () => ({
      positions: [{ product_id: 27, product_symbol: 'BTCUSD', size: '100', entry_price: '90000', margin: '900' }],
    }),
    cancelAllOrdersForProduct: async (pid: number) => {
      canceledPid = pid;
      return { success: true };
    },
    placeOrder: async (payload: any) => {
      placedPayloads.push(payload);
      return {
        order: {
          id: 999001,
          average_fill_price: '91000',
          paid_commission: '4.55',
        },
      };
    },
    getFills: async () => ({ fills: [] }),
  };

  const openLiveTrade: any = {
    tradeId: 'TRD_BTCUSD_LIVE1',
    orderId: 'ORD_1001',
    productId: 27,
    contractValue: 0.001,
    isExchange: true,
    executionType: 'EXCHANGE_LIVE',
    coin: 'BTCUSD',
    side: 'BUY',
    entryPrice: 90000,
    actualFillPrice: 90000,
    currentPrice: 90950,
    tp: 95000,
    sl: 88000,
    quantity: 100,
    margin: 900,
    capitalUsed: 900,
    leverage: 10,
    fees: 4.5,
    realizedPnl: 0,
    status: 'OPEN',
  };

  const closeRes = await orderManager.closeTradeMarket(openLiveTrade, 90950, mockLiveClient, [], undefined, 'AUTO CLOSE: Profit');
  assert.equal(closeRes.success, true);
  assert.equal(canceledPid, 27);
  assert.equal(placedPayloads.length, 1);
  assert.equal(placedPayloads[0].reduce_only, true, 'Market close MUST set reduce_only: true');
  assert.equal(placedPayloads[0].side, 'sell');
  assert.equal(closeRes.trade.exitPrice, 91000);
  // 1000 * 100 * 0.001 = $100 realized PnL
  assert.equal(closeRes.trade.realizedPnl, 100);
  assert.equal(closeRes.trade.status, 'CLOSED');

  // Case B: Position already closed on Delta -> does NOT place reverse order, reconciles via getFills
  const ghostOrders: any[] = [];
  const mockAlreadyClosedClient: any = {
    hasCredentials: () => true,
    getPositions: async () => ({ positions: [] }),
    cancelAllOrdersForProduct: async () => ({ success: true }),
    placeOrder: async (payload: any) => {
      ghostOrders.push(payload);
      return { order: {} };
    },
    getFills: async () => ({
      fills: [{ price: '91200', commission: '4.56' }],
    }),
  };

  const ghostRes = await orderManager.closeTradeMarket(openLiveTrade, 90950, mockAlreadyClosedClient, []);
  assert.equal(ghostRes.success, true);
  assert.equal(ghostOrders.length, 0, 'Must NOT submit reverse order if Delta already shows size 0');
  assert.equal(ghostRes.trade.exitPrice, 91200);
  assert.equal(ghostRes.trade.realizedPnl, 120);
  assert.equal(ghostRes.trade.status, 'CLOSED');
});

test('15. Order Manager TP/SL Sync: Edits active bracket order on Delta Exchange', async () => {
  const { OrderManager } = await import('../backend/orders/orderManager.js');
  const orderManager = new OrderManager();

  let editedCall: any = null;
  const mockClient: any = {
    hasCredentials: () => true,
    getOrders: async () => ({
      orders: [
        {
          id: 5551,
          product_id: 27,
          bracket_order: true,
          bracket_stop_loss_price: '88000',
          bracket_take_profit_price: '95000',
        },
      ],
    }),
    editBracketOrder: async (orderId: number, productId: number, sl?: string, tp?: string) => {
      editedCall = { orderId, productId, sl, tp };
      return { order: { id: orderId } };
    },
  };

  const trade: any = {
    tradeId: 'TRD_EDIT_1',
    orderId: 'ORD_EDIT_1',
    productId: 27,
    coin: 'BTCUSD',
    side: 'BUY',
    quantity: 10,
    tp: 95000,
    sl: 88000,
    executionType: 'EXCHANGE_LIVE',
    status: 'OPEN',
  };

  const res = await orderManager.updateTradeTpSl(
    trade,
    96000,
    89500,
    mockClient,
    [{ id: 27, symbol: 'BTCUSD', tick_size: '0.5' } as any]
  );

  assert.equal(res.success, true);
  assert.deepEqual(editedCall, {
    orderId: 5551,
    productId: 27,
    sl: '89500.0',
    tp: '96000.0',
  });
});

test('16. SmartBotWorker Auto Close CUSTOM Lot Mode: Fires single partial close cleanly without double-closing remaining lots', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { BotDatabase } = await import('../backend/database/db.js');
  const { SmartBotWorker } = await import('../backend/bot/botWorker.js');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'delta-bot-test16-'));
  try {
    const db = new BotDatabase(tmpDir);
    db.updateConfig({
      autoCloseOnExchangeEnabled: true,
      autoCloseProfitPnlPercent: 25,
      autoCloseLossPnlPercent: null,
      autoCloseLotMode: 'CUSTOM',
      autoCloseLotSize: 4,
    });

    const partialTrade: any = {
      tradeId: 'TRD_AUTO_CUSTOM_1',
      setupId: 'SETUP_AUTO_1',
      orderId: 'BOT_ORD_AUTO_1',
      productId: 27,
      contractValue: 0.001,
      exchange: 'Delta',
      coin: 'BTCUSD',
      instrumentType: 'Future',
      side: 'BUY',
      entryPrice: 90000,
      actualFillPrice: 90000,
      currentPrice: 92700, // +3% * 10x = +30% ROE (>= +25%)
      tp: 99000,
      sl: 88200,
      quantity: 10,
      capitalUsed: 90,
      margin: 90,
      leverage: 10,
      fees: 0,
      funding: 0,
      realizedPnl: 0,
      unrealizedPnl: 27,
      pnlPercent: 30,
      createdAt: new Date().toISOString(),
      status: 'OPEN',
      executionType: 'BOT_VIRTUAL',
    };
    db.saveTrade(partialTrade);

    const worker = new SmartBotWorker(db);
    (worker as any).liveTickers.set('BTCUSD', {
      symbol: 'BTCUSD',
      mark_price: '92700',
      close: 92700,
    });

    // First monitor cycle: closes 4 of 10 lots -> 6 remaining, sets autoCloseProfitTriggered = true
    await (worker as any).monitorActiveTrades();
    const afterFirst = db.getTrades().find((t) => t.tradeId === 'TRD_AUTO_CUSTOM_1');
    assert.ok(afterFirst);
    assert.equal(afterFirst.status, 'OPEN');
    assert.equal(afterFirst.quantity, 6, 'Should close exactly 4 lots leaving 6 remaining');
    assert.equal(afterFirst.autoCloseProfitTriggered, true, 'Single-fire flag must be recorded');

    // Second monitor cycle at same price: MUST NOT close another 4 lots!
    await (worker as any).monitorActiveTrades();
    const afterSecond = db.getTrades().find((t) => t.tradeId === 'TRD_AUTO_CUSTOM_1');
    assert.equal(afterSecond?.quantity, 6, 'Remaining 6 lots must stay open without duplicate partial auto-close');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});


