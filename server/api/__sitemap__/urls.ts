import type { SitemapUrlInput } from '#sitemap/types'

export default defineCachedEventHandler(async (): Promise<SitemapUrlInput[]> => {
    const venues = await $fetch<VenueSummary[]>(
        'https://pintchecker.co.uk/api/venues'
    )

    return venues.map(venue => (
        {
            loc: `/venue/${venue.venueRef}`,
        }
    ))
},
    {
        maxAge: 60 * 60 * 24, // 1 day
        name: 'sitemap-venues',
    }
)
