/**
 * Derives a Cloudinary public_id from a secure URL.
 * Example: https://res.cloudinary.com/demo/image/upload/v123/firmas/foo.webp -> "firmas/foo"
 * Returns null when the URL cannot be parsed.
 */
export const extractPublicIdFromUrl = (url) => {
	if (typeof url !== 'string' || !url) return null;
	const match = url.match(/\/upload\/(?:v\d+\/)?(.+?)(?:\.[^.\/]+)?$/);
	return match ? match[1] : null;
};
