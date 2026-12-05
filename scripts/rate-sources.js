(function (root) {
    const sources = {
        manual: { name: 'Ручной ввод', url: null },
        bakai: { name: 'Бакай · безналичный', url: 'https://bakai.kg/ru/' },
        postanska: { name: 'Poštanska · безналичная покупка', url: 'https://www.posted.co.rs/korisno/kursna-lista.html' },
        visa: { name: 'Visa · копия Kylc · USD → валюта', url: 'https://www.kylc.com/huilv/i-visa/usd/rsd.html' },
        unired: { name: 'Unired · Curso · RUB → USD', url: 'https://t.me/s/CursoUz' },
        multi: { name: 'МТС ELQR · Curso · RUB → KGS', url: 'https://t.me/s/CursoUz' }
    };
    function lookup(feed, source, from, to, now = Date.now()) {
        if (!feed || feed.schemaVersion !== 1 || !Array.isArray(feed.quotes)) return { error: 'Курсы ещё не загружены.' };
        const quote = feed.quotes.find(item => item.source === source && item.from === from && item.to === to);
        if (!quote) return { previousQuote: feed.lastKnownQuotes?.find(item => item.source === source && item.from === from && item.to === to), error: feed.providers?.[source]?.status === 'unavailable' ? feed.providers[source].message : 'В источнике нет курса для этой пары. Введите его вручную.' };
        const age = now - Date.parse(quote.fetchedAt);
        const maxHours = source === 'visa' || source === 'postanska' ? 24 : ['unired', 'multi'].includes(source) ? 36 : 6;
        if (quote.available !== true || !Number.isFinite(quote.rate) || quote.rate <= 0 || !Number.isFinite(age) || age < -300000 || age > maxHours * 3600000) {
            return { previousQuote: quote, error: 'Свежий курс недоступен. Проверьте источник или введите курс вручную.' };
        }
        if (source === 'unired' || source === 'multi') {
            const sourceAge = now - Date.parse(quote.sourceUpdatedAt);
            if (!Number.isFinite(sourceAge) || sourceAge < -300000 || sourceAge > 36 * 3600000) return { previousQuote: quote, error: 'Утренняя публикация устарела. Проверьте курс в приложении или задайте вручную.' };
        }
        if (source === 'visa') {
            const dateAge = now - Date.parse(quote.sourceDate);
            if (!Number.isFinite(dateAge) || dateAge < -86400000 || dateAge > 3 * 86400000) return { previousQuote: quote, error: 'Дата курса Visa устарела. Проверьте оригинал или задайте курс вручную.' };
        }
        if (source === 'postanska') {
            const date = new Date(quote.sourceDate);
            const dateAge = now - date.getTime();
            if (!Number.isFinite(dateAge) || date.toISOString().slice(0, 10) !== quote.sourceDate || dateAge < -3600000 || dateAge > 5 * 86400000) {
                return { previousQuote: quote, error: 'Курсовой список Poštanska устарел или его дата некорректна.' };
            }
        }
        return { quote, warning: quote.retained ? 'Последнее обновление не удалось. Используется ранее полученный курс от ' + (quote.sourceUpdatedAt || quote.sourceDate || quote.fetchedAt) + '.' : age > 6 * 3600000 ? 'Обновление задерживается. Используется ранее полученный курс от ' + (quote.sourceUpdatedAt || quote.sourceDate || quote.fetchedAt) + '; получен ' + new Date(quote.fetchedAt).toLocaleString('ru-RU') + '.' : undefined };
    }
    const api = { sources, lookup };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else root.RateSources = api;
})(typeof window !== 'undefined' ? window : globalThis);
