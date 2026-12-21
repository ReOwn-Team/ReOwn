/** Review.status values. Only "visible" reviews count publicly; an admin may set "hidden". */
export const REVIEW_VISIBLE = "visible";
export const REVIEW_HIDDEN = "hidden";

/** Minimum number of visible reviews before the average is presented as reliable. */
export const RELIABLE_REVIEW_COUNT = 3;
export const KYC_VERIFIED = 2;

export interface Reputation {
    reviewCount: number;
    averageRating: number | null;
    /** True once there are enough reviews for the average to mean something. */
    reliable: boolean;
    kycVerified: boolean;
    badges: Array<"kyc_verified" | "top_rated">;
}

/** Computed only from real data: User.kycStatus and visible Review ratings. */
export function computeReputation(input: {
    kycStatus: number;
    ratings: number[];
}): Reputation {
    const count = input.ratings.length;
    const sum = input.ratings.reduce((a, b) => a + b, 0);
    const average = count ? Math.round((sum / count) * 10) / 10 : null;
    const reliable = count >= RELIABLE_REVIEW_COUNT;
    const kycVerified = input.kycStatus === KYC_VERIFIED;
    const badges: Reputation["badges"] = [];
    if (kycVerified) badges.push("kyc_verified");
    if (reliable && average !== null && average >= 4.5) badges.push("top_rated");
    return {
        reviewCount: count,
        averageRating: average,
        reliable,
        kycVerified,
        badges,
    };
}
