import asyncio, json
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'])
        pg = await b.new_page(viewport={'width':915,'height':412}, has_touch=True, is_mobile=True)
        errs=[]
        pg.on('console', lambda m: errs.append(m.type+': '+m.text) if m.type=='error' else None)
        pg.on('pageerror', lambda e: errs.append('PAGEERROR '+str(e)))
        await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_timeout(3000)
        st = lambda: pg.evaluate("JSON.stringify({st:__game.state, ph:__game.sim.phase, lvl:__game.run.level, score:__game.run.score, done:__game.sim.done, ev:__game.sim.ev})")
        await pg.evaluate("__game.SAVE().settings.tut=true; __game.newRun('main',{env:'sunset'}); __game.watch(true)")
        for k in range(4):
            await pg.evaluate("__game.ff(12)"); await pg.wait_for_timeout(2600)  # banner + fade timers
            await pg.evaluate("__game.watch(true)")
            print('after pass', k+1, await st())
        await pg.screenshot(path='/tmp/f_pass5.png')
        # now let the player (no input) fail
        await pg.evaluate("__game.watch(false)")
        await pg.evaluate("__game.ff(12)"); await pg.wait_for_timeout(3000)
        print('fail', await st())
        await pg.screenshot(path='/tmp/f_continue.png')
        await pg.evaluate("document.querySelector('#cNo')?.click()")
        await pg.wait_for_timeout(5500)
        print('result', await st())
        await pg.screenshot(path='/tmp/f_result.png')
        await pg.click('#rReplay'); await pg.wait_for_timeout(2500)
        await pg.screenshot(path='/tmp/f_replay.png')
        await pg.click('#rpX'); await pg.wait_for_timeout(300)
        await pg.click('#rMenu'); await pg.wait_for_timeout(1500)
        print('menu', await st(), await pg.evaluate("JSON.stringify({best:__game.SAVE().best, coins:__game.SAVE().coins})"))
        await pg.click('#m_equip'); await pg.wait_for_timeout(500); await pg.screenshot(path='/tmp/f_equip.png')
        await pg.click('#pBack'); await pg.click('#m_set'); await pg.wait_for_timeout(500); await pg.screenshot(path='/tmp/f_set.png')
        print('\n'.join(errs) or 'no console errors')
        await b.close()
asyncio.run(main())
